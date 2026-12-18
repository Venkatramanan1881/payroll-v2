//! Email sign-in links sent by Firebase Authentication (in place of our own emailed code when FIREBASE_API_KEY is
//! set). The server does both halves, so the browser needs no Firebase library and nothing from Firebase is trusted
//! unchecked: it asks Firebase to email a link to the address HR has on file, and later asks Firebase whether the
//! link's one-time code belongs to that same address.

use std::sync::Arc;

const BASE: &str = "https://identitytoolkit.googleapis.com/v1/accounts";

#[derive(Clone)]
pub struct EmailLinks {
    client: reqwest::Client,
    /// The project's web API key (public; it only names the project).
    key: Arc<str>,
}

impl EmailLinks {
    pub fn new(key: &str) -> Self {
        let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(15)).build().expect("TLS client");
        Self { client, key: key.trim().into() }
    }

    /// Firebase emails `email` a sign-in link that returns to `continue_url`. The error never contains the key.
    pub async fn send(&self, email: &str, continue_url: &str) -> Result<(), String> {
        let body = serde_json::json!({ "requestType": "EMAIL_SIGNIN", "email": email, "continueUrl": continue_url, "canHandleCodeInApp": true });
        let res = self
            .client
            .post(format!("{BASE}:sendOobCode"))
            .query(&[("key", &*self.key)])
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("Firebase unreachable: {}", e.without_url()))?;
        if res.status().is_success() {
            return Ok(());
        }
        let status = res.status();
        Err(format!("Firebase {status}: {}", firebase_error(res).await))
    }

    /// Whether `oob_code` is a live sign-in link for `email` (Firebase uses it up). Ok(false): wrong, used or expired.
    pub async fn check(&self, email: &str, oob_code: &str) -> Result<bool, String> {
        let res = self
            .client
            .post(format!("{BASE}:signInWithEmailLink"))
            .query(&[("key", &*self.key)])
            .json(&serde_json::json!({ "email": email, "oobCode": oob_code }))
            .send()
            .await
            .map_err(|e| format!("Firebase unreachable: {}", e.without_url()))?;
        if res.status() == reqwest::StatusCode::BAD_REQUEST {
            let m = firebase_error(res).await;
            return if m.starts_with("INVALID_OOB_CODE") || m.starts_with("EXPIRED_OOB_CODE") || m.starts_with("INVALID_EMAIL") { Ok(false) } else { Err(format!("Firebase: {m}")) };
        }
        if !res.status().is_success() {
            let status = res.status();
            return Err(format!("Firebase {status}: {}", firebase_error(res).await));
        }
        let v: serde_json::Value = res.json().await.map_err(|_| "Firebase sent an unreadable reply".to_string())?;
        Ok(v["email"].as_str().is_some_and(|e| e.eq_ignore_ascii_case(email.trim())))
    }
}

/// Firebase's error code ("INVALID_OOB_CODE", "OPERATION_NOT_ALLOWED : …"), at most 200 characters.
async fn firebase_error(res: reqwest::Response) -> String {
    let v: serde_json::Value = res.json().await.unwrap_or_default();
    v["error"]["message"].as_str().unwrap_or("no detail").chars().take(200).collect()
}
