## 2023-10-27 - SSRF in Proxy Endpoint
**Vulnerability:** A Server-Side Request Forgery (SSRF) vulnerability existed in `apps/api/src/routes/proxy.ts`. The proxy route constructed the target upstream URL via string concatenation (`${upstreamBaseUrl.replace(/\/$/, "")}${tail}`) without validating if the resulting URL's origin was strictly the same as the base upstream URL.
**Learning:** URL string concatenation with unvalidated user input (like the path component of a proxy request) can trick URL parsers (e.g., using `@` or `//` or `http://`) into shifting the origin of the final URL to an attacker-controlled host.
**Prevention:** Always use the `URL` constructor to compose or validate URLs from components, and explicitly verify that the composed URL's `.origin` strictly matches the intended `.origin`.

## 2024-05-18 - Missing Global Security Headers in API
**Vulnerability:** Fastify API lacked defense-in-depth security headers like `X-Content-Type-Options`, `X-Frame-Options`, and `Strict-Transport-Security`. While local apps are less exposed, missing these limits protections against clickjacking and MIME-sniffing.
**Learning:** Security headers are often overlooked in local-first or internal APIs, but adopting a zero-trust or defense-in-depth approach requires them everywhere.
**Prevention:** Integrate standard HTTP security headers globally (e.g. in the `onRequest` hook) at project inception.
