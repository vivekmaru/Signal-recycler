## 2023-10-27 - SSRF in Proxy Endpoint
**Vulnerability:** A Server-Side Request Forgery (SSRF) vulnerability existed in `apps/api/src/routes/proxy.ts`. The proxy route constructed the target upstream URL via string concatenation (`${upstreamBaseUrl.replace(/\/$/, "")}${tail}`) without validating if the resulting URL's origin was strictly the same as the base upstream URL.
**Learning:** URL string concatenation with unvalidated user input (like the path component of a proxy request) can trick URL parsers (e.g., using `@` or `//` or `http://`) into shifting the origin of the final URL to an attacker-controlled host.
**Prevention:** Always use the `URL` constructor to compose or validate URLs from components, and explicitly verify that the composed URL's `.origin` strictly matches the intended `.origin`.
## 2025-02-05 - SSRF in Proxy Endpoint
**Vulnerability:** A Server-Side Request Forgery (SSRF) vulnerability existed in `apps/api/src/routes/proxy.ts`. The proxy route constructed the target upstream URL via string concatenation (`${upstreamBaseUrl.replace(/\/$/, "")}${tail}`) without validating if the resulting URL's origin was strictly the same as the base upstream URL.
**Learning:** URL string concatenation with unvalidated user input (like the path component of a proxy request) can trick URL parsers (e.g., using `@` or `//` or `http://`) into shifting the origin of the final URL to an attacker-controlled host.
**Prevention:** Always use the `URL` constructor to compose or validate URLs from components, and explicitly verify that the composed URL's `.origin` strictly matches the intended `.origin`.

## 2023-10-27 - Security Headers Missing
**Vulnerability:** Fastify responses did not include standard security headers (X-Content-Type-Options, X-Frame-Options, Strict-Transport-Security), leaving the application vulnerable to MIME-sniffing, Clickjacking, and potentially insecure transport downgrades (though usually deployed behind a proxy).
**Learning:** Security headers should be globally configured in the `onRequest` hook for all routes instead of relying on external proxies, providing defense in depth directly at the application layer.
**Prevention:** Always include `reply.header("X-Content-Type-Options", "nosniff")`, `reply.header("X-Frame-Options", "DENY")`, and `reply.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains")` in the global Fastify setup hooks.
