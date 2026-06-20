const app = "https://api.openai.com";
const cases = [
  "@malicious.com",
  "//@malicious.com",
  "//malicious.com"
];

for (const c of cases) {
  const tail = "/" + c;
  const parsedBase = new URL(app);
  const cleanTail = tail.replace(/^[/\\]+/, "");
  const separator = cleanTail === "" || cleanTail.startsWith("?") ? "" : "/";
  const rawUrl = `${app.replace(/\/$/, "")}${separator}${cleanTail}`;
  const parsedUrl = new URL(rawUrl);

  if (parsedUrl.origin !== parsedBase.origin) {
    console.log(`${c} BLOCKED`);
  } else {
    console.log(`${c} NOT BLOCKED (origin: ${parsedUrl.origin})`);
  }
}
