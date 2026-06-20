const tail = "//@malicious.com";
const upstreamBaseUrl = "https://api.openai.com";

const parsedBase = new URL(upstreamBaseUrl);
const cleanTail = tail.replace(/^[/\\]+/, "");
const separator = cleanTail === "" || cleanTail.startsWith("?") ? "" : "/";
const rawUrl = `${upstreamBaseUrl.replace(/\/$/, "")}${separator}${cleanTail}`;
const parsedUrl = new URL(rawUrl);

console.log(rawUrl);
console.log(parsedUrl.origin);
console.log(parsedBase.origin);
console.log(parsedUrl.origin !== parsedBase.origin);
