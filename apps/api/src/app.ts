import path from "node:path";
import cors from "@fastify/cors";
import Fastify, { type FastifyInstance } from "fastify";
import { type ContextIndexReadiness } from "@signal-recycler/shared";
import { registerContextIndexRoutes } from "./routes/contextIndex.js";
import { registerDemoRoutes } from "./routes/demo.js";
import { registerEvalRoutes } from "./routes/evals.js";
import {
  registerProxyRoutes,
  REQUEST_ENTITY_HEADERS_TO_DROP_BEFORE_PARSE,
} from "./routes/proxy.js";
import { registerRuleRoutes } from "./routes/rules.js";
import { registerSessionRoutes } from "./routes/sessions.js";
import { type createAgentAdapterRegistry } from "./services/agentAdapters.js";
import { type ContextIndexStore } from "./services/contextIndexStore.js";
import { createLazyContextIndexStore } from "./services/contextIndexRuntime.js";
import { type SignalRecyclerStore } from "./store.js";
import { type CodexRunner } from "./types.js";

type AppOptions = {
  store: SignalRecyclerStore;
  codexRunner: CodexRunner;
  projectId: string;
  workingDirectory: string;
  databasePath?: string;
  contextIndexDbPath?: string;
  contextIndexStoreFactory?: (path: string) => ContextIndexStore;
  evalReportDir?: string;
  upstreamBaseUrl?: string;
  agentAdapterRegistry?: ReturnType<typeof createAgentAdapterRegistry>;
};

export async function createApp(options: AppOptions): Promise<FastifyInstance> {
  const { projectId, workingDirectory } = options;
  const dashboardUrl =
    process.env.SIGNAL_RECYCLER_DASHBOARD_URL ?? "http://127.0.0.1:5173";
  const contextIndexStore = createLazyContextIndexStore({
    dbPath: options.contextIndexDbPath ?? options.databasePath ?? ":memory:",
    ...(options.contextIndexStoreFactory
      ? { storeFactory: options.contextIndexStoreFactory }
      : {}),
  });

  const app = Fastify({
    logger: process.env.SIGNAL_RECYCLER_LOG_LEVEL
      ? { level: process.env.SIGNAL_RECYCLER_LOG_LEVEL }
      : false,
  });

  app.addHook("onClose", async () => {
    contextIndexStore.close();
  });

  app.removeContentTypeParser("application/json");
  app.addContentTypeParser(
    "application/json",
    { parseAs: "string" },
    (request, body, done) => {
      try {
        const text = body.toString();
        if (request.url.startsWith("/proxy/")) {
          if (text.length === 0) {
            done(null, undefined);
            return;
          }
          try {
            done(null, JSON.parse(text));
          } catch {
            done(null, text);
          }
          return;
        }
        done(null, text.length === 0 ? {} : JSON.parse(text));
      } catch (error) {
        done(error as Error);
      }
    },
  );

  await app.register(cors, {
    origin: dashboardCorsOrigins(dashboardUrl),
  });

  app.addHook("onRequest", async (request, reply) => {
    // 🛡️ Sentinel: Global security headers for defense-in-depth against
    // MIME-sniffing, clickjacking, and downgrade attacks.
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains",
    );

    if (!request.url.startsWith("/proxy/")) return;
    for (const key of REQUEST_ENTITY_HEADERS_TO_DROP_BEFORE_PARSE) {
      delete request.raw.headers[key];
    }
  });

  app.get("/health", async () => ({ ok: true }));

  app.get("/api/config", async () => {
    const databasePath = options.databasePath ?? "";
    return {
      projectId,
      workingDirectory,
      workingDirectoryBasename: path.basename(workingDirectory),
      availableAdapters: options.agentAdapterRegistry?.listAvailable() ?? [
        "default",
        "mock",
        "codex_sdk",
      ],
      defaultAdapter:
        options.agentAdapterRegistry?.defaultAdapterId() ?? "codex_sdk",
      dashboardUrl,
      database: {
        basename: databasePath ? path.basename(databasePath) : null,
        isSmoke: databasePath.includes("smoke"),
      },
      contextIndex: contextIndexReadiness(),
    };
  });

  await registerSessionRoutes(app, { ...options, contextIndexStore });
  await registerDemoRoutes(app, options);
  await registerRuleRoutes(app, options);
  await registerEvalRoutes(app, {
    evalReportDir:
      options.evalReportDir ??
      path.join(workingDirectory, ".signal-recycler/evals"),
  });
  await registerContextIndexRoutes(app, {
    projectId,
    workingDirectory,
    contextIndexStore,
  });
  await registerProxyRoutes(app, options);

  return app;

  function contextIndexReadiness(): ContextIndexReadiness {
    const readiness = contextIndexStore.get();
    if (readiness.ok) {
      return {
        available: true,
        status: "available",
        error: null,
      };
    }

    return {
      available: false,
      status: "unavailable",
      error: {
        message: readiness.error.message,
      },
    };
  }
}

function dashboardCorsOrigins(dashboardUrl: string): string[] {
  return Array.from(
    new Set([
      normalizeCorsOrigin(dashboardUrl),
      "http://127.0.0.1:5173",
      "http://localhost:5173",
    ]),
  );
}

function normalizeCorsOrigin(value: string): string {
  try {
    return new URL(value).origin;
  } catch {
    return value.trim().replace(/\/+$/, "");
  }
}
