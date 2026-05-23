import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { chromium } from "playwright";

const host = "127.0.0.1";
const repoRoot = process.cwd();
const tempDir = await mkdtemp(join(tmpdir(), "signal-recycler-compare-replay-"));
const dbPath = join(tempDir, "signal-recycler-smoke.sqlite");
const processes = [];
const consoleMessages = [];
const ansiEscapePattern = /\x1B\[[0-?]*[ -/]*[@-~]/g;

try {
  const api = startProcess("pnpm", ["--filter", "@signal-recycler/api", "exec", "tsx", "src/server.ts"], {
    PORT: "0",
    SIGNAL_RECYCLER_DB: dbPath,
    SIGNAL_RECYCLER_PROJECT_ID: "compare-replay-smoke",
    SIGNAL_RECYCLER_WORKDIR: repoRoot
  });
  processes.push(api);
  const apiBase = await waitForProcessUrl(api, /Signal Recycler API listening on (http:\/\/127\.0\.0\.1:\d+)/);
  await waitForJson(`${apiBase}/health`);

  const web = startProcess(
    "pnpm",
    ["--filter", "@signal-recycler/web", "exec", "vite", "--host", host, "--port", "0"],
    {
      SIGNAL_RECYCLER_API_URL: apiBase
    }
  );
  processes.push(web);
  const webBase = await waitForProcessUrl(web, /Local:\s+(http:\/\/127\.0\.0\.1:\d+\/?)/);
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
  const headers = {
    ...(options.body !== undefined ? { "content-type": "application/json" } : {}),
    ...(options.headers ?? {})
  };
  const response = await fetch(`${base}${path}`, { ...options, headers });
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
  child.output = "";
  child.stdout.on("data", (chunk) => {
    child.output += chunk.toString();
    process.stdout.write(`[${args.at(-1) ?? command}] ${chunk}`);
  });
  child.stderr.on("data", (chunk) => {
    child.output += chunk.toString();
    process.stderr.write(`[${args.at(-1) ?? command}] ${chunk}`);
  });
  child.on("exit", (code, signal) => {
    if (code !== 0 && signal !== "SIGTERM") {
      consoleMessages.push(`${command} ${args.join(" ")} exited with ${code ?? signal}`);
    }
  });
  return child;
}

async function waitForProcessUrl(child, pattern) {
  return waitFor(() => {
    const match = stripAnsi(child.output).match(pattern);
    if (!match?.[1]) throw new Error("Waiting for process URL.");
    return match[1].replace(/\/$/, "");
  });
}

function stripAnsi(value) {
  return value.replace(ansiEscapePattern, "");
}

async function stopProcess(child) {
  if (child.exitCode !== null) return;
  child.kill("SIGTERM");
  const exited = await waitForExit(child, 5000);
  if (exited) return;

  child.kill("SIGKILL");
  await waitForExit(child, 2000);
}

async function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null) return true;
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      child.off("exit", onExit);
      resolve(false);
    }, timeoutMs);
    const onExit = () => {
      clearTimeout(timeout);
      resolve(true);
    };
    child.once("exit", onExit);
  });
}
