## 2023-10-27 - SSRF in Proxy Endpoint
**Vulnerability:** A Server-Side Request Forgery (SSRF) vulnerability existed in `apps/api/src/routes/proxy.ts`. The proxy route constructed the target upstream URL via string concatenation (`${upstreamBaseUrl.replace(/\/$/, "")}${tail}`) without validating if the resulting URL's origin was strictly the same as the base upstream URL.
**Learning:** URL string concatenation with unvalidated user input (like the path component of a proxy request) can trick URL parsers (e.g., using `@` or `//` or `http://`) into shifting the origin of the final URL to an attacker-controlled host.
**Prevention:** Always use the `URL` constructor to compose or validate URLs from components, and explicitly verify that the composed URL's `.origin` strictly matches the intended `.origin`.
## 2026-07-22 - Add Global HTTP Security Headers
**Vulnerability:** Missing global application-wide HTTP security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Strict-Transport-Security`).
**Learning:** For the Fastify API backend, global request interception and application-wide HTTP security headers should be centrally configured manually via `reply.header()` in the `onRequest` hook in `apps/api/src/app.ts`, avoiding new external security dependencies like `@fastify/helmet`.
**Prevention:** Incorporate this manual header setting pattern for global hooks in standard fastify API bootstrapping.
