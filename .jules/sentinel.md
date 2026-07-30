## 2023-10-27 - SSRF in Proxy Endpoint
**Vulnerability:** A Server-Side Request Forgery (SSRF) vulnerability existed in `apps/api/src/routes/proxy.ts`. The proxy route constructed the target upstream URL via string concatenation (`${upstreamBaseUrl.replace(/\/$/, "")}${tail}`) without validating if the resulting URL's origin was strictly the same as the base upstream URL.
**Learning:** URL string concatenation with unvalidated user input (like the path component of a proxy request) can trick URL parsers (e.g., using `@` or `//` or `http://`) into shifting the origin of the final URL to an attacker-controlled host.
**Prevention:** Always use the `URL` constructor to compose or validate URLs from components, and explicitly verify that the composed URL's `.origin` strictly matches the intended `.origin`.
## 2023-10-27 - [Add global HTTP security headers]
**Vulnerability:** The Fastify API backend was missing standard application-wide HTTP security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Strict-Transport-Security`).
**Learning:** Security headers were omitted, likely due to an avoidance of external dependencies like `@fastify/helmet`, leaving the application open to framing, MIME sniffing, and insecure connection downgrades.
**Prevention:** Rather than bringing in external heavy middleware for simple headers, centrally configure them manually using the Fastify app's `onRequest` hook (`reply.header()`) early in the app lifecycle.
