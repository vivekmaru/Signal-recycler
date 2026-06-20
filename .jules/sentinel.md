## 2023-10-27 - SSRF in Proxy Endpoint
**Vulnerability:** A Server-Side Request Forgery (SSRF) vulnerability existed in `apps/api/src/routes/proxy.ts`. The proxy route constructed the target upstream URL via string concatenation (`${upstreamBaseUrl.replace(/\/$/, "")}${tail}`) without validating if the resulting URL's origin was strictly the same as the base upstream URL.
**Learning:** URL string concatenation with unvalidated user input (like the path component of a proxy request) can trick URL parsers (e.g., using `@` or `//` or `http://`) into shifting the origin of the final URL to an attacker-controlled host.
**Prevention:** Always use the `URL` constructor to compose or validate URLs from components, and explicitly verify that the composed URL's `.origin` strictly matches the intended `.origin`.

## 2025-02-23 - Prevent SSRF in proxy route

**Vulnerability:** The proxy route used direct string concatenation to append user input (`tail`) to the `upstreamBaseUrl`. This allowed an attacker to shift the origin authority by passing inputs like `//@malicious.com` or `@malicious.com`, bypassing the SSRF verification because the JS `URL` constructor's behavior causes the authority to either stay seemingly safe but fetch unexpectedly, or fail to catch shifts when trailing slashes weren't strictly handled.
**Learning:** Directly concatenating parts of a URL path, particularly an attacker-controlled suffix, is unsafe when parsed directly by `URL`. Standard URL parsing handles `//` and `@` as authority indicators depending on context, making simple path construction vulnerable to origin modification.
**Prevention:** Always sanitize/remove leading slashes, backslashes, and explicitly join paths with a single slash (or omit if handling query parameters).
