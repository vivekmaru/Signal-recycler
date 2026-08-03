## 2023-10-27 - SSRF in Proxy Endpoint
**Vulnerability:** A Server-Side Request Forgery (SSRF) vulnerability existed in `apps/api/src/routes/proxy.ts`. The proxy route constructed the target upstream URL via string concatenation (`${upstreamBaseUrl.replace(/\/$/, "")}${tail}`) without validating if the resulting URL's origin was strictly the same as the base upstream URL.
**Learning:** URL string concatenation with unvalidated user input (like the path component of a proxy request) can trick URL parsers (e.g., using `@` or `//` or `http://`) into shifting the origin of the final URL to an attacker-controlled host.
**Prevention:** Always use the `URL` constructor to compose or validate URLs from components, and explicitly verify that the composed URL's `.origin` strictly matches the intended `.origin`.

## 2024-10-25 - [Missing Standard API Security Headers]
**Vulnerability:** Fastify API globally lacked basic defense-in-depth security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Strict-Transport-Security`).
**Learning:** These headers are important globally for an API server, especially when used locally to avoid MIME sniffing and framing attacks.
**Prevention:** Ensure fastify `onRequest` hooks natively append global application security headers if an external middleware (like helmet) is explicitly avoided.
