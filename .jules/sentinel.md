## 2023-10-27 - SSRF in Proxy Endpoint
**Vulnerability:** A Server-Side Request Forgery (SSRF) vulnerability existed in `apps/api/src/routes/proxy.ts`. The proxy route constructed the target upstream URL via string concatenation (`${upstreamBaseUrl.replace(/\/$/, "")}${tail}`) without validating if the resulting URL's origin was strictly the same as the base upstream URL.
**Learning:** URL string concatenation with unvalidated user input (like the path component of a proxy request) can trick URL parsers (e.g., using `@` or `//` or `http://`) into shifting the origin of the final URL to an attacker-controlled host.
**Prevention:** Always use the `URL` constructor to compose or validate URLs from components, and explicitly verify that the composed URL's `.origin` strictly matches the intended `.origin`.

## 2025-02-18 - Missing Global Security Headers
**Vulnerability:** The Fastify API backend was missing standard HTTP security headers (like `X-Content-Type-Options`, `X-Frame-Options`, `Strict-Transport-Security`), leaving it potentially vulnerable to MIME sniffing, clickjacking, and non-HTTPS downgrades.
**Learning:** In this project, global request interception and application-wide HTTP security headers should be centrally configured manually via `reply.header()` in the `onRequest` hook in `apps/api/src/app.ts`, avoiding new external security dependencies like `@fastify/helmet`.
**Prevention:** Always ensure standard security headers are applied in the global `onRequest` hook when setting up new Fastify applications in this repository.
