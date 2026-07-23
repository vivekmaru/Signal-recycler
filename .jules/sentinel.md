## 2023-10-27 - SSRF in Proxy Endpoint
**Vulnerability:** A Server-Side Request Forgery (SSRF) vulnerability existed in `apps/api/src/routes/proxy.ts`. The proxy route constructed the target upstream URL via string concatenation (`${upstreamBaseUrl.replace(/\/$/, "")}${tail}`) without validating if the resulting URL's origin was strictly the same as the base upstream URL.
**Learning:** URL string concatenation with unvalidated user input (like the path component of a proxy request) can trick URL parsers (e.g., using `@` or `//` or `http://`) into shifting the origin of the final URL to an attacker-controlled host.
**Prevention:** Always use the `URL` constructor to compose or validate URLs from components, and explicitly verify that the composed URL's `.origin` strictly matches the intended `.origin`.
## 2025-02-25 - [Adding Security Headers Manually in Fastify]
**Vulnerability:** Missing standard HTTP security headers (X-Content-Type-Options, X-Frame-Options, Strict-Transport-Security) exposed the API to common web vulnerabilities like MIME sniffing and Clickjacking.
**Learning:** The project constraint explicitly prohibits adding new external dependencies for security tasks (e.g. `@fastify/helmet`) unless absolutely necessary, forcing manual header injection.
**Prevention:** When building APIs with Fastify without helmet-like plugins, ensure global security headers are injected in a global `onRequest` hook using `reply.header()`.
