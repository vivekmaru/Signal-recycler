## 2023-10-27 - SSRF in Proxy Endpoint
**Vulnerability:** A Server-Side Request Forgery (SSRF) vulnerability existed in `apps/api/src/routes/proxy.ts`. The proxy route constructed the target upstream URL via string concatenation (`${upstreamBaseUrl.replace(/\/$/, "")}${tail}`) without validating if the resulting URL's origin was strictly the same as the base upstream URL.
**Learning:** URL string concatenation with unvalidated user input (like the path component of a proxy request) can trick URL parsers (e.g., using `@` or `//` or `http://`) into shifting the origin of the final URL to an attacker-controlled host.
**Prevention:** Always use the `URL` constructor to compose or validate URLs from components, and explicitly verify that the composed URL's `.origin` strictly matches the intended `.origin`.

## 2023-10-28 - SSRF Proxy Path Injection Fix
**Vulnerability:** A logic flaw in `apps/api/src/routes/proxy.ts` concatenated an unvalidated request path `tail` to `upstreamBaseUrl` which allowed `//` and `?` inputs to unintentionally alter the destination or break the routing by introducing double slashes or missing separators.
**Learning:** Preventing SSRF or open-redirects via URL string concatenation requires stripping leading slashes from paths and strictly joining them to the base URL only when appropriate, avoiding duplicate or unneeded slashes before parsing with the `URL` constructor.
**Prevention:** Explicitly sanitize path inputs and use logic like `cleanTail === "" || cleanTail.startsWith("?") ? "" : "/"` when prepending paths before passing them to the URL constructor.
