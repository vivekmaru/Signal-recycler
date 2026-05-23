#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const owner = "vivekmaru";
const repo = "Signal-recycler";
const repoSlug = `${owner}/${repo}`;
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const rawOutputPath = join(root, ".signal-recycler/review-learning/pr-metadata.json");
const signalOutputPath = join(root, "docs/research/pr-review-learning/review-signals.json");

const ACTIONABLE_BADGES = /\bP[0-3]\b|Badge/;
const NOISE_PATTERNS = [
  /Review limit reached/i,
  /Review skipped/i,
  /finishing_touch_checkbox/i,
  /Thanks for using \[CodeRabbit\]/i,
  /Comment `@coderabbitai help`/i,
  /Jules, reporting for duty/i
];

function runJson(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1024 * 1024 * 64,
    ...options
  });
  if (result.status !== 0) {
    throw new Error(
      [
        `Command failed: ${command} ${args.join(" ")}`,
        result.stdout.trim(),
        result.stderr.trim()
      ]
        .filter(Boolean)
        .join("\n")
    );
  }
  return JSON.parse(result.stdout);
}

function ghGraphql(query, fields) {
  const args = ["api", "graphql", "-f", `query=${query}`];
  for (const [key, value] of Object.entries(fields)) {
    args.push(key === "number" ? "-F" : "-f", `${key}=${value}`);
  }
  return runJson("gh", args);
}

function bodyKind(body) {
  if (NOISE_PATTERNS.some((pattern) => pattern.test(body))) return "noise";
  if (ACTIONABLE_BADGES.test(body)) return "actionable-review";
  if (/requested changes/i.test(body)) return "actionable-review";
  if (/Codex Review/i.test(body)) return "review-container";
  return "context";
}

function titleFromBody(body) {
  const plain = body
    .replace(/<[^>]+>/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\*\*/g, "")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return plain?.replace(/^P[0-3]\s+/, "").slice(0, 180) ?? "";
}

function extractPriority(body) {
  const match = body.match(/\bP([0-3])\b/);
  return match ? `P${match[1]}` : null;
}

function unwrapNodes(connection) {
  return connection?.nodes ?? [];
}

const prList = runJson("gh", [
  "pr",
  "list",
  "--repo",
  repoSlug,
  "--state",
  "all",
  "--limit",
  "100",
  "--json",
  "number,title,state,createdAt,updatedAt,closedAt,mergedAt,baseRefName,headRefName,author,url"
]).sort((left, right) => left.number - right.number);

const query = `
query($owner:String!,$repo:String!,$number:Int!){
  repository(owner:$owner,name:$repo){
    pullRequest(number:$number){
      number
      title
      state
      isDraft
      createdAt
      updatedAt
      closedAt
      mergedAt
      baseRefName
      headRefName
      url
      mergeStateStatus
      reviewDecision
      author { login }
      files(first:100){nodes{path additions deletions}}
      comments(first:100){nodes{author{login} body createdAt updatedAt url}}
      reviews(first:100){nodes{author{login} body state submittedAt commit{oid} url comments(first:100){nodes{path line body url}}}}
      reviewThreads(first:100){nodes{id isResolved path line comments(first:100){nodes{author{login} body createdAt updatedAt url}}}}
      commits(last:100){nodes{commit{oid abbreviatedOid messageHeadline committedDate}}}
    }
  }
}`;

const pullRequests = [];
for (const pr of prList) {
  const result = ghGraphql(query, { owner, repo, number: String(pr.number) });
  pullRequests.push(result.data.repository.pullRequest);
}

const signals = pullRequests.flatMap((pr) => {
  const threadSignals = unwrapNodes(pr.reviewThreads).flatMap((thread) =>
    unwrapNodes(thread.comments).map((comment) => ({
      source: "review-thread",
      kind: bodyKind(comment.body),
      priority: extractPriority(comment.body),
      pr: pr.number,
      prTitle: pr.title,
      prState: pr.state,
      prUrl: pr.url,
      baseRefName: pr.baseRefName,
      headRefName: pr.headRefName,
      isResolved: thread.isResolved,
      path: thread.path,
      line: thread.line,
      author: comment.author?.login ?? null,
      url: comment.url,
      title: titleFromBody(comment.body),
      body: comment.body
    }))
  );
  const reviewSignals = unwrapNodes(pr.reviews).flatMap((review) =>
    unwrapNodes(review.comments).map((comment) => ({
      source: "review-inline-comment",
      kind: bodyKind(comment.body),
      priority: extractPriority(comment.body),
      pr: pr.number,
      prTitle: pr.title,
      prState: pr.state,
      prUrl: pr.url,
      baseRefName: pr.baseRefName,
      headRefName: pr.headRefName,
      reviewState: review.state,
      path: comment.path,
      line: comment.line,
      author: review.author?.login ?? null,
      url: comment.url,
      title: titleFromBody(comment.body),
      body: comment.body
    }))
  );
  const issueSignals = unwrapNodes(pr.comments).map((comment) => ({
    source: "issue-comment",
    kind: bodyKind(comment.body),
    priority: extractPriority(comment.body),
    pr: pr.number,
    prTitle: pr.title,
    prState: pr.state,
    prUrl: pr.url,
    baseRefName: pr.baseRefName,
    headRefName: pr.headRefName,
    author: comment.author?.login ?? null,
    url: comment.url,
    title: titleFromBody(comment.body),
    body: comment.body
  }));
  return [...threadSignals, ...reviewSignals, ...issueSignals];
});

const actionableSignals = uniqueSignals(signals.filter((signal) => signal.kind !== "noise"));
const summary = {
  generatedAt: new Date().toISOString(),
  repo: repoSlug,
  pullRequests: pullRequests.length,
  firstPr: pullRequests[0]?.number ?? null,
  lastPr: pullRequests.at(-1)?.number ?? null,
  mergedPullRequests: pullRequests.filter((pr) => pr.mergedAt).length,
  openPullRequests: pullRequests.filter((pr) => pr.state === "OPEN").length,
  reviewThreads: pullRequests.reduce((sum, pr) => sum + unwrapNodes(pr.reviewThreads).length, 0),
  unresolvedReviewThreads: pullRequests.reduce(
    (sum, pr) => sum + unwrapNodes(pr.reviewThreads).filter((thread) => !thread.isResolved).length,
    0
  ),
  normalizedSignals: signals.length,
  actionableSignals: actionableSignals.length
};

mkdirSync(dirname(rawOutputPath), { recursive: true });
mkdirSync(dirname(signalOutputPath), { recursive: true });
writeFileSync(rawOutputPath, `${JSON.stringify({ summary, pullRequests }, null, 2)}\n`, "utf8");
writeFileSync(signalOutputPath, `${JSON.stringify({ summary, signals: actionableSignals }, null, 2)}\n`, "utf8");

console.log(`Fetched ${summary.pullRequests} PRs from ${repoSlug}`);
console.log(`Review threads: ${summary.reviewThreads}, unresolved: ${summary.unresolvedReviewThreads}`);
console.log(`Actionable/context signals: ${summary.actionableSignals}`);
console.log(`Raw metadata: ${rawOutputPath}`);
console.log(`Normalized signals: ${signalOutputPath}`);

function uniqueSignals(items) {
  const seen = new Set();
  const unique = [];
  for (const item of items) {
    const key = [
      item.pr,
      item.kind,
      item.priority,
      item.path,
      item.line,
      item.title,
      item.body
    ].join("\u0000");
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  return unique;
}
