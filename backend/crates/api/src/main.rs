use anyhow::Context;
use sqlx::postgres::PgPoolOptions;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .init();

    let url = std::env::var("DATABASE_URL").context("DATABASE_URL is not set")?;
    // Lazy: the server starts even if the database is briefly unreachable; /health/ready reports it.
    // No ping before each request (a whole round trip); a dead connection fails one request and is dropped.
    // min_connections keeps warm connections, whose prepared statements are cached, instead of reconnecting.
    let pool = PgPoolOptions::new()
        .max_connections(10)
        .min_connections(4)
        .test_before_acquire(false)
        .connect_lazy(&url)?;
    let jwt_secret = std::env::var("JWT_SECRET").context("JWT_SECRET is not set")?;
    anyhow::ensure!(jwt_secret.len() >= 32, "JWT_SECRET must be at least 32 characters");
    let totp_secret = std::env::var("TOTP_ENCRYPTION_KEY").context("TOTP_ENCRYPTION_KEY is not set")?;
    anyhow::ensure!(totp_secret.len() >= 32, "TOTP_ENCRYPTION_KEY must be at least 32 characters");
    let mut state = api::AppState::new(pool, &jwt_secret, &totp_secret);
    // Optional: without it the /internal job routes refuse every call.
    if let Ok(t) = std::env::var("JOBS_TOKEN") {
        anyhow::ensure!(t.len() >= 32, "JOBS_TOKEN must be at least 32 characters");
        state = state.with_jobs_token(&t);
    }
    // Optional: without SMTP_HOST or ZEPTOMAIL_TOKEN nothing is emailed and mail events wait in the outbox.
    // SMTP (Zoho Mail: smtp.zoho.in, 465, the mailbox and an app password) wins when both are set.
    if let Ok(host) = std::env::var("SMTP_HOST") {
        let user = std::env::var("SMTP_USER").context("SMTP_USER is required with SMTP_HOST")?;
        let password = std::env::var("SMTP_PASSWORD").context("SMTP_PASSWORD is required with SMTP_HOST")?;
        let port: u16 = std::env::var("SMTP_PORT").ok().map(|p| p.parse()).transpose().context("SMTP_PORT must be a number")?.unwrap_or(465);
        let from = std::env::var("MAIL_FROM").unwrap_or_else(|_| user.clone());
        let app_url = std::env::var("APP_BASE_URL").context("APP_BASE_URL is required with SMTP_HOST")?;
        let mailer = api::mail::Mailer::smtp(&host, port, &user, password.trim(), &from).map_err(anyhow::Error::msg)?;
        tracing::info!(host, port, "email through SMTP");
        state = state.with_mailer(mailer, &app_url);
    } else if let Ok(token) = std::env::var("ZEPTOMAIL_TOKEN") {
        let from = std::env::var("MAIL_FROM").context("MAIL_FROM is required with ZEPTOMAIL_TOKEN")?;
        let app_url = std::env::var("APP_BASE_URL").context("APP_BASE_URL is required with ZEPTOMAIL_TOKEN")?;
        let url = std::env::var("ZEPTOMAIL_URL").unwrap_or_else(|_| api::mail::ZEPTOMAIL_URL.into());
        state = state.with_mailer(api::mail::Mailer::zepto(&url, &token, &from), &app_url);
    }
    // Optional: Firebase emails employees a sign-in link (instead of our code) when FIREBASE_API_KEY is set.
    if let Ok(key) = std::env::var("FIREBASE_API_KEY") {
        let app_url = std::env::var("APP_BASE_URL").context("APP_BASE_URL is required with FIREBASE_API_KEY")?;
        tracing::info!("employee email sign-in: Firebase links");
        state = state.with_email_links(api::firebase::EmailLinks::new(&key), &app_url);
    }
    // Uploaded files (bulk imports). Defaults to ./files.
    if let Ok(dir) = std::env::var("FILE_DIR") {
        state = state.with_files_dir(dir);
    }
    let port = std::env::var("PORT").unwrap_or_else(|_| "8080".into());
    let listener = tokio::net::TcpListener::bind(format!("0.0.0.0:{port}")).await?;
    tracing::info!("listening on {port}");
    // Dev only: no scheduler runs locally, so poll the outbox here (recalculations after punches and corrections).
    // Never set this on a deployed server; the scheduler calls /internal/outbox/dispatch there.
    if let Some(secs) = std::env::var("OUTBOX_POLL_SECS").ok().and_then(|v| v.parse::<u64>().ok()).filter(|n| *n > 0) {
        tracing::warn!("OUTBOX_POLL_SECS={secs}: dispatching the outbox in-process");
        let s = state.clone();
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(std::time::Duration::from_secs(secs));
            loop {
                tick.tick().await;
                if let Err(e) = api::jobs::dispatch_once(&s).await {
                    tracing::warn!(error = ?e, "outbox poll failed");
                }
            }
        });
        // The attendance jobs too: the nightly sweep once a day after 00:30 India time (checked hourly)
        // (set DEV_NIGHTLY_ON_START=1 to also run it when the server starts).
        let s = state.clone();
        tokio::spawn(async move {
            let half_past = chrono::NaiveTime::from_hms_opt(0, 30, 0).unwrap();
            // The last night already run: today's if it is past 00:30 now, else yesterday's.
            let now = chrono::Utc::now() + chrono::Duration::minutes(330);
            let passed = if now.time() >= half_past { now.date_naive() } else { now.date_naive() - chrono::Duration::days(1) };
            let mut last_night = if std::env::var("DEV_NIGHTLY_ON_START").is_ok_and(|v| v == "1") { None } else { Some(passed) };
            let mut tick = tokio::time::interval(std::time::Duration::from_secs(3600));
            loop {
                tick.tick().await;
                let india = chrono::Utc::now() + chrono::Duration::minutes(330);
                let nightly = last_night != Some(india.date_naive()) && india.time() >= half_past;
                match api::jobs::dev_attendance_jobs(&s, nightly).await {
                    Ok(r) => {
                        if nightly {
                            last_night = Some(india.date_naive());
                        }
                        tracing::info!(nightly, result = %r, "attendance jobs ran");
                    }
                    Err(e) => tracing::warn!(error = ?e, "attendance jobs failed"),
                }
            }
        });
    }
    let mut app = api::router(state);
    // Dev only: a page to call every route by hand at /dev/api. Ignored on Cloud Run (K_SERVICE set).
    if std::env::var("API_EXPLORER").is_ok_and(|v| v == "1") && std::env::var("K_SERVICE").is_err() {
        tracing::warn!("API explorer on at /dev/api");
        app = app.merge(api::explorer::router());
    }
    if api::auth::mfa_disabled() {
        tracing::warn!("MFA_DISABLED=1: admin and vendor sign in with a password only. Never set this on a deployed server.");
    }
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            tokio::signal::ctrl_c().await.ok();
        })
        .await?;
    Ok(())
}
