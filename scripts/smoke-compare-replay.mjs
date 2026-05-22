import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { chromium } from "playwright";

const host = "127.0.0.1";
const repoRoot = process.cwd();
const apiPort = await freePort();
const webPort = await freePort();
const apiBase = `http://${host}:${apiPort}`;
const webBase = `http://${host}:${webPort}`;
const tempDir = await mkdtemp(join(tmpdir(), "signal-recycler-compare-replay-"));
const dbPath = join(tempDir, "signal-recycler-smoke.sqlite");
const processes = [];
const consoleMessages = [];

try {
  const api = startProcess("pnpm", ["--filter", "@signal-recycler/api", "exec", "tsx", "src/server.ts"], {
    PORT: String(apiPort),
    SIGNAL_RECYCLER_DB: dbPath,
    SIGNAL_RECYCLER_PROJECT_ID: "compare-replay-smoke",
    SIGNAL_RECYCLER_WORKDIR: repoRoot
  });
  processes.push(api);
  await waitForJson(`${apiBase}/health`);

  const web = startProcess(
    "pnpm",
    ["--filter", "@signal-recycler/web", "exec", "vite", "--host", host, "--port", String(webPort), "--strictPort"],
    {
      SIGNAL_RECYCLER_API_URL: apiBase
    }
  );
  processes.push(web);
  await waitForText(webBase);

  await request(apiBase, "/api/memories", {
    method: "POST",
    body: JSON.stringify({
      category: "package-manager",
      rule: "Use pnpm for package scripts.",
      reason: "The workspace uses pnpm.",
      memoryType: "command_convention",
      scope: { type: "project", value: null }
    })
  });

  const session = await request(apiBase, "/api/sessions", {
    method: "POST",
    body: JSON.stringify({ title: "Compare replay browser smoke" })
  });
  await request(apiBase, `/api/sessions/${session.id}/run`, {
    method: "POST",
    body: JSON.stringify({
      prompt: "Run package manager validation with pnpm.",
      adapter: "mock"
    })
  });

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on("console", (message) => {
      if (message.type() === "error" || message.type() === "warning") {
        consoleMessages.push(`${message.type()}: ${message.text()}`);
      }
    });
    page.on("pageerror", (error) => {
      consoleMessages.push(`pageerror: ${error.message}`);
    });

    await page.goto(`${webBase}/sessions/${encodeURIComponent(session.id)}`);
    await page.getByRole("heading", { level: 1, name: "Compare replay browser smoke" }).waitFor();

    const compareButton = page.getByRole("button", { name: "Compare" });
    await expectEnabled(compareButton, "Compare button");
    await compareButton.click();
    await page.getByRole("heading", { name: "Compare execution" }).waitFor();
    await page.getByText("With memory").waitFor();
    await page.getByText("Without memory").waitFor();
    await page.getByText("responses differ").waitFor();
    await page.getByText("Checking learned constraints from playbook").waitFor();
    await page.getByText("Encountered a failure").waitFor();

    const replayButton = page.getByRole("button", { name: "Replay" });
    await expectEnabled(replayButton, "Replay button");
    await replayButton.click();
    await page.waitForURL((url) => url.pathname.startsWith("/sessions/") && !url.pathname.endsWith(session.id));
    await page.getByRole("heading", { level: 1, name: /Replay: Compare replay browser smoke/ }).waitFor();

    if (consoleMessages.length > 0) {
      throw new Error(`Browser console emitted errors/warnings:\n${consoleMessages.join("\n")}`);
    }

    console.log(
      JSON.stringify(
        {
          sourceSessionId: session.id,
          replayPath: new URL(page.url()).pathname,
          checked: ["compare-button", "diff-tab-result", "replay-navigation"]
        },
        null,
        2
      )
    );
  } finally {
    await browser.close();
  }
} finally {
  await Promise.all(processes.map((child) => stopProcess(child)));
  await rm(tempDir, { recursive: true, force: true });
}

async function request(base, path, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${base}${path}`, { headers, ...options });
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}: ${await response.text()}`);
  }
  return response.json();
}

async function waitForJson(url) {
  await waitFor(async () => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    await response.json();
  });
}

async function waitForText(url) {
  await waitFor(async () => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    await response.text();
  });
}

async function waitFor(fn, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  throw lastError ?? new Error("Timed out waiting for condition.");
}

async function expectEnabled(locator, label) {
  await locator.waitFor();
  if (!(await locator.isEnabled())) {
    throw new Error(`${label} should be enabled.`);
  }
}

function startProcess(command, args, env) {
  const child = spawn(command, args, {
    cwd: repoRoot,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"]
  });
  child.stdout.on("data", (chunk) => process.stdout.write(`[${args.at(-1) ?? command}] ${chunk}`));
  child.stderr.on("data", (chunk) => process.stderr.write(`[${args.at(-1) ?? command}] ${chunk}`));
  child.on("exit", (code, signal) => {
    if (code !== 0 && signal !== "SIGTERM") {
      consoleMessages.push(`${command} ${args.join(" ")} exited with ${code ?? signal}`);
    }
  });
  return child;
}

async function stopProcess(child) {
  if (child.exitCode !== null) return;
  child.kill("SIGTERM");
  await new Promise((resolve) => child.once("exit", resolve));
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, resolve);
  });
  const address = server.address();
  await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  if (!address || typeof address === "string") throw new Error("Unable to allocate a free port.");
  return address.port;
}
