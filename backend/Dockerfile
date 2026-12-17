# API service image for Cloud Run (TSD 3.1 item 3). Built by Cloud Build from the backend folder:
#   gcloud builds submit backend --tag <region>-docker.pkg.dev/<project>/payroll/api
# No SQL is checked at compile time, so the build needs no database.
FROM rust:1-bookworm AS build
WORKDIR /src
COPY . .
RUN cargo build --release -p api --bin api

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=build /src/target/release/api /app/api
# shortcut: uploads and exports on the instance's disk until Cloud Storage is built (TSD 3.x); they do not survive a restart.
ENV FILE_DIR=/tmp/files
# Cloud Run sets PORT (8080).
CMD ["/app/api"]
