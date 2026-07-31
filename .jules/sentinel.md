## 2023-10-27 - SSRF in Proxy Endpoint
**Vulnerability:** A Server-Side Request Forgery (SSRF) vulnerability existed in `apps/api/src/routes/proxy.ts`. The proxy route constructed the target upstream URL via string concatenation (`${upstreamBaseUrl.replace(/\/$/, "")}${tail}`) without validating if the resulting URL's origin was strictly the same as the base upstream URL.
**Learning:** URL string concatenation with unvalidated user input (like the path component of a proxy request) can trick URL parsers (e.g., using `@` or `//` or `http://`) into shifting the origin of the final URL to an attacker-controlled host.
**Prevention:** Always use the `URL` constructor to compose or validate URLs from components, and explicitly verify that the composed URL's `.origin` strictly matches the intended `.origin`.

## 2024-07-31 - [Security Headers via Native Fastify Hooks]
**Vulnerability:** Missing application-wide HTTP security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Strict-Transport-Security`).
**Learning:** Using heavy third-party middlewares like `@fastify/helmet` isn't strictly necessary when Fastify exposes simple, performant native request interception APIs (`app.addHook("onRequest")`).
**Prevention:** Always consider implementing fundamental defense-in-depth headers manually on lightweight native router hooks before resorting to external dependencies.
