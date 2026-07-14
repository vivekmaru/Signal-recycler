## 2023-10-27 - SSRF in Proxy Endpoint
**Vulnerability:** A Server-Side Request Forgery (SSRF) vulnerability existed in `apps/api/src/routes/proxy.ts`. The proxy route constructed the target upstream URL via string concatenation (`${upstreamBaseUrl.replace(/\/$/, "")}${tail}`) without validating if the resulting URL's origin was strictly the same as the base upstream URL.
**Learning:** URL string concatenation with unvalidated user input (like the path component of a proxy request) can trick URL parsers (e.g., using `@` or `//` or `http://`) into shifting the origin of the final URL to an attacker-controlled host.
**Prevention:** Always use the `URL` constructor to compose or validate URLs from components, and explicitly verify that the composed URL's `.origin` strictly matches the intended `.origin`.

## 2025-02-18 - Missing global security headers
**Vulnerability:** The application was missing basic security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Strict-Transport-Security`) globally on HTTP responses.
**Learning:** These headers were not set because the focus was primarily on functional endpoints and API proxies. We addressed this using native Fastify hooks (specifically `app.addHook("onRequest", ...)` in `app.ts`) rather than introducing external dependencies like `@fastify/helmet`.
**Prevention:** Make sure to configure application-wide HTTP security headers centrally via `reply.header()` in the `onRequest` hook when setting up new Fastify instances.
