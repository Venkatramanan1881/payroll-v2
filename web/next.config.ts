import type { NextConfig } from "next";

// The browser calls /v1/* on this origin; Next forwards to the Rust API, so no CORS setup is needed.
const api = process.env.API_URL ?? "http://localhost:8080";

// Baseline security headers for the web app's own pages (the /v1 proxy keeps the API's own headers).
// A full script-src CSP with per-request nonces is a tracked follow-up; it needs testing across pages.
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
];

const config: NextConfig = {
  // A self-contained server for the Cloud Run image (Dockerfile); `next dev` ignores it.
  output: "standalone",
  async rewrites() {
    return [{ source: "/v1/:path*", destination: `${api}/v1/:path*` }];
  },
  async headers() {
    // Everything except the /v1 API proxy, which carries the Rust API's own headers.
    return [{ source: "/((?!v1/).*)", headers: securityHeaders }];
  },
};

export default config;
