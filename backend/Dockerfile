# API service image for Cloud Run (TSD 3.1 item 3). Built by Cloud Build from the backend folder (deploy/deploy.sh):
#   gcloud builds submit backend --config backend/cloudbuild.yaml --substitutions _IMAGE=...,_CACHE=...
# No SQL is checked at compile time, so the build needs no database.
# The libraries the API uses are built in their own layer (cargo-chef) and that layer is cached in the registry, so a
# build only recompiles our own crates unless Cargo.lock changed.
FROM rust:1-bookworm AS chef
RUN cargo install cargo-chef --locked
WORKDIR /src

FROM chef AS plan
COPY . .
RUN cargo chef prepare --recipe-path recipe.json

FROM chef AS build
COPY --from=plan /src/recipe.json recipe.json
RUN cargo chef cook --release -p api --recipe-path recipe.json
COPY . .
RUN cargo build --release -p api --bin api

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=build /src/target/release/api /app/api
# shortcut: uploads and exports on the instance's disk until Cloud Storage is built (TSD 3.x); they do not survive a restart.
ENV FILE_DIR=/tmp/files
# Cloud Run sets PORT (8080).
CMD ["/app/api"]
