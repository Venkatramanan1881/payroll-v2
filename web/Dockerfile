# Web app image for Cloud Run. Built by Cloud Build from the web folder with the API's address:
#   gcloud builds submit web --config web/cloudbuild.yaml --substitutions _API_URL=https://...
# API_URL is read at build time: Next writes the /v1/* forwarding into the build.
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG API_URL
ENV API_URL=$API_URL NEXT_TELEMETRY_DISABLED=1
RUN test -n "$API_URL" && npm run build

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
# Cloud Run sets PORT (8080); the standalone server reads it.
CMD ["node", "server.js"]
