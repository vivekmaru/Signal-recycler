import { createApp } from "./apps/api/src/server.js";

async function test() {
  const app = await createApp({
    store: {
      listApprovedRules: () => []
    },
    codexRunner: {
      run: async () => ({ finalResponse: "ok", items: [] })
    },
    projectId: "test",
    workingDirectory: "/tmp"
  });

  const res = await app.inject({
    method: "GET",
    url: "/proxy/@malicious.com"
  });
  console.log(res.statusCode);
  console.log(res.body);
}

test();
