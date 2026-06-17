import Fastify from "fastify";
import { registerProxyRoutes } from "./apps/api/src/routes/proxy.js";

async function main() {
  const app = Fastify();
  await registerProxyRoutes(app, {
    store: { listApprovedRules: () => [], createEvent: () => {} } as any,
    codexRunner: {} as any,
    projectId: "test",
    workingDirectory: "/test",
    upstreamBaseUrl: "https://api.openai.com"
  });

  const response = await app.inject({
    method: "GET",
    url: "/proxy/@malicious.com"
  });
  console.log("Status:", response.statusCode);
  console.log("Body:", response.payload);
}
main();
