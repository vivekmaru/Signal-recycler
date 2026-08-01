## 2023-10-27 - SSRF in Proxy Endpoint
**Vulnerability:** A Server-Side Request Forgery (SSRF) vulnerability existed in `apps/api/src/routes/proxy.ts`. The proxy route constructed the target upstream URL via string concatenation (`${upstreamBaseUrl.replace(/\/$/, "")}${tail}`) without validating if the resulting URL's origin was strictly the same as the base upstream URL.
**Learning:** URL string concatenation with unvalidated user input (like the path component of a proxy request) can trick URL parsers (e.g., using `@` or `//` or `http://`) into shifting the origin of the final URL to an attacker-controlled host.
**Prevention:** Always use the `URL` constructor to compose or validate URLs from components, and explicitly verify that the composed URL's `.origin` strictly matches the intended `.origin`.

## 2025-02-14 - Add Global Security Headers
**Vulnerability:** Fastify API backend was missing critical HTTP security headers (X-Content-Type-Options, X-Frame-Options, Strict-Transport-Security), reducing defense-in-depth against attacks like MIME sniffing or clickjacking.
**Learning:** Adding new security packages (like @fastify/helmet) isn't always the best approach, especially when the goal is a minimal, focused change. Fastify's native `reply.header()` within a global `onRequest` hook provides a native, low-overhead way to set global headers without adding dependency bulk.
**Prevention:** Always verify if a native framework hook (like `app.addHook("onRequest")`) can fulfill a security requirement before pulling in external middleware.
