## 2023-10-27 - SSRF in Proxy Endpoint
**Vulnerability:** A Server-Side Request Forgery (SSRF) vulnerability existed in `apps/api/src/routes/proxy.ts`. The proxy route constructed the target upstream URL via string concatenation (`${upstreamBaseUrl.replace(/\/$/, "")}${tail}`) without validating if the resulting URL's origin was strictly the same as the base upstream URL.
**Learning:** URL string concatenation with unvalidated user input (like the path component of a proxy request) can trick URL parsers (e.g., using `@` or `//` or `http://`) into shifting the origin of the final URL to an attacker-controlled host.
**Prevention:** Always use the `URL` constructor to compose or validate URLs from components, and explicitly verify that the composed URL's `.origin` strictly matches the intended `.origin`.

## 2026-08-01 - Missing Security Headers
**Vulnerability:** The API lacked basic security headers (like X-Content-Type-Options, X-Frame-Options, and Strict-Transport-Security), exposing the app to potential MIME-sniffing and clickjacking vectors, and leaving HTTPS unenforced on supported domains.
**Learning:** Security headers should be configured globally at the app level. In a Fastify server without `fastify-helmet`, this is achieved by manually injecting the headers into responses via an `onRequest` lifecycle hook.
**Prevention:** Establish a default `onRequest` hook that centralizes application-wide security headers (e.g., HSTS, no-sniff, clickjacking protections) for all newly created Fastify server instances.
