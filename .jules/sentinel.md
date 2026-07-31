## 2023-10-27 - SSRF in Proxy Endpoint
**Vulnerability:** A Server-Side Request Forgery (SSRF) vulnerability existed in `apps/api/src/routes/proxy.ts`. The proxy route constructed the target upstream URL via string concatenation (`${upstreamBaseUrl.replace(/\/$/, "")}${tail}`) without validating if the resulting URL's origin was strictly the same as the base upstream URL.
**Learning:** URL string concatenation with unvalidated user input (like the path component of a proxy request) can trick URL parsers (e.g., using `@` or `//` or `http://`) into shifting the origin of the final URL to an attacker-controlled host.
**Prevention:** Always use the `URL` constructor to compose or validate URLs from components, and explicitly verify that the composed URL's `.origin` strictly matches the intended `.origin`.

## 2026-07-31 - Centralized Security Headers
**Vulnerability:** Missing fundamental HTTP security headers (e.g., `X-Content-Type-Options`, `X-Frame-Options`, `Strict-Transport-Security`) left the application vulnerable to MIME-sniffing, clickjacking, and permitted downgrade attacks.
**Learning:** In Fastify applications, using the `onRequest` hook provides a centralized place to globally enforce security headers without needing to introduce external dependencies (like `@fastify/helmet`) which might bloat or complicate the deployment.
**Prevention:** Apply security headers using `reply.header()` within a global Fastify `onRequest` hook to ensure all routes, including dynamically registered ones, inherit the defense-in-depth protections.
