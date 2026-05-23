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
  const attempts = options.attempts ?? 3;
  let lastResult;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const result = spawnSync(command, args, {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 1024 * 1024 * 64,
      ...options
    });
    if (result.status === 0) {
      return JSON.parse(result.stdout);
    }
    lastResult = result;
    if (attempt < attempts && isRetryableFailure(result)) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 * attempt);
      continue;
    }
    break;
  }

  throw new Error(
    [
      `Command failed: ${command} ${args.join(" ")}`,
      lastResult?.stdout.trim(),
      lastResult?.stderr.trim()
    ]
      .filter(Boolean)
      .join("\n")
  );
}

function isRetryableFailure(result) {
  const output = `${result.stdout}\n${result.stderr}`;
  return /connect: connection refused|TLS handshake timeout|temporary failure|timed out|502 Bad Gateway|503 Service Unavailable|504 Gateway Timeout/i.test(
    output
  );
}

function ghGraphql(query, fields = {}) {
  const args = ["api", "graphql", "-f", `query=${query}`];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue;
    args.push(key === "number" ? "-F" : "-f", `${key}=${value}`);
  }
  return runJson("gh", args);
}

function bodyKind(body) {
  const text = body ?? "";
  if (NOISE_PATTERNS.some((pattern) => pattern.test(text))) return "noise";
  if (ACTIONABLE_BADGES.test(text)) return "actionable-review";
  if (/requested changes/i.test(text)) return "actionable-review";
  if (/Codex Review/i.test(text)) return "review-container";
  return "context";
}

function titleFromBody(body) {
  const plain = (body ?? "")
    .replace(/<[^>]+>/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\*\*/g, "")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return plain?.replace(/^P[0-3]\s+/, "").slice(0, 180) ?? "";
}

function extractPriority(body) {
  const match = (body ?? "").match(/\bP([0-3])\b/);
  return match ? `P${match[1]}` : null;
}

function unwrapNodes(connection) {
  return connection?.nodes ?? [];
}

function paginate(query, fields, connectionPath) {
  const nodes = [];
  let after = null;
  do {
    const result = ghGraphql(query, { ...fields, after });
    const connection = connectionPath(result);
    nodes.push(...unwrapNodes(connection));
    after = connection?.pageInfo?.hasNextPage ? connection.pageInfo.endCursor : null;
  } while (after);
  return nodes;
}

function fetchPrList() {
  const query = `
query($owner:String!,$repo:String!,$after:String){
  repository(owner:$owner,name:$repo){
    pullRequests(first:100, after:$after, states:[OPEN,CLOSED,MERGED], orderBy:{field:CREATED_AT,direction:ASC}){
      pageInfo{hasNextPage endCursor}
      nodes{
        number
        title
        state
        createdAt
        updatedAt
        closedAt
        mergedAt
        baseRefName
        headRefName
        author{login}
        url
      }
    }
  }
}`;
  return paginate(query, { owner, repo }, (result) => result.data.repository.pullRequests).sort(
    (left, right) => left.number - right.number
  );
}

function fetchPrCore(number) {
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
      author{login}
    }
  }
}`;
  return ghGraphql(query, { owner, repo, number }).data.repository.pullRequest;
}

function fetchFiles(number) {
  const query = `
query($owner:String!,$repo:String!,$number:Int!,$after:String){
  repository(owner:$owner,name:$repo){
    pullRequest(number:$number){
      files(first:100, after:$after){
        pageInfo{hasNextPage endCursor}
        nodes{path additions deletions}
      }
    }
  }
}`;
  return paginate(query, { owner, repo, number }, (result) => result.data.repository.pullRequest.files);
}

function fetchIssueComments(number) {
  const query = `
query($owner:String!,$repo:String!,$number:Int!,$after:String){
  repository(owner:$owner,name:$repo){
    pullRequest(number:$number){
      comments(first:100, after:$after){
        pageInfo{hasNextPage endCursor}
        nodes{author{login} body createdAt updatedAt url}
      }
    }
  }
}`;
  return paginate(query, { owner, repo, number }, (result) => result.data.repository.pullRequest.comments);
}

function fetchCommits(number) {
  const query = `
query($owner:String!,$repo:String!,$number:Int!,$after:String){
  repository(owner:$owner,name:$repo){
    pullRequest(number:$number){
      commits(first:100, after:$after){
        pageInfo{hasNextPage endCursor}
        nodes{commit{oid abbreviatedOid messageHeadline committedDate}}
      }
    }
  }
}`;
  return paginate(query, { owner, repo, number }, (result) => result.data.repository.pullRequest.commits);
}

function fetchReviews(number) {
  const query = `
query($owner:String!,$repo:String!,$number:Int!,$after:String){
  repository(owner:$owner,name:$repo){
    pullRequest(number:$number){
      reviews(first:100, after:$after){
        pageInfo{hasNextPage endCursor}
        nodes{id author{login} body state submittedAt commit{oid} url}
      }
    }
  }
}`;
  return paginate(query, { owner, repo, number }, (result) => result.data.repository.pullRequest.reviews).map(
    (review) => ({
      ...review,
      comments: { nodes: fetchReviewComments(review.id) }
    })
  );
}

function fetchReviewComments(reviewId) {
  const query = `
query($id:ID!,$after:String){
  node(id:$id){
    ... on PullRequestReview{
      comments(first:100, after:$after){
        pageInfo{hasNextPage endCursor}
        nodes{path line body url}
      }
    }
  }
}`;
  return paginate(query, { id: reviewId }, (result) => result.data.node.comments);
}

function fetchReviewThreads(number) {
  const query = `
query($owner:String!,$repo:String!,$number:Int!,$after:String){
  repository(owner:$owner,name:$repo){
    pullRequest(number:$number){
      reviewThreads(first:100, after:$after){
        pageInfo{hasNextPage endCursor}
        nodes{
          id
          isResolved
          path
          line
          comments(first:100){pageInfo{hasNextPage endCursor} nodes{author{login} body createdAt updatedAt url}}
        }
      }
    }
  }
}`;
  return paginate(query, { owner, repo, number }, (result) => result.data.repository.pullRequest.reviewThreads).map(
    (thread) => ({
      ...thread,
      comments: {
        nodes: thread.comments.pageInfo.hasNextPage
          ? fetchThreadComments(thread.id)
          : unwrapNodes(thread.comments)
      }
    })
  );
}

function fetchThreadComments(threadId) {
  const query = `
query($id:ID!,$after:String){
  node(id:$id){
    ... on PullRequestReviewThread{
      comments(first:100, after:$after){
        pageInfo{hasNextPage endCursor}
        nodes{author{login} body createdAt updatedAt url}
      }
    }
  }
}`;
  return paginate(query, { id: threadId }, (result) => result.data.node.comments);
}

function fetchPullRequest(pr) {
  const core = fetchPrCore(pr.number);
  return {
    ...core,
    files: { nodes: fetchFiles(pr.number) },
    comments: { nodes: fetchIssueComments(pr.number) },
    reviews: { nodes: fetchReviews(pr.number) },
    reviewThreads: { nodes: fetchReviewThreads(pr.number) },
    commits: { nodes: fetchCommits(pr.number) }
  };
}

const prList = fetchPrList();
const pullRequests = prList.map((pr) => fetchPullRequest(pr));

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
      body: comment.body ?? ""
    }))
  );
  const reviewBodySignals = unwrapNodes(pr.reviews)
    .filter((review) => (review.body ?? "").trim() !== "")
    .map((review) => ({
      source: "review-body",
      kind: bodyKind(review.body),
      priority: extractPriority(review.body),
      pr: pr.number,
      prTitle: pr.title,
      prState: pr.state,
      prUrl: pr.url,
      baseRefName: pr.baseRefName,
      headRefName: pr.headRefName,
      reviewState: review.state,
      author: review.author?.login ?? null,
      url: review.url,
      title: titleFromBody(review.body),
      body: review.body ?? ""
    }));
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
      body: comment.body ?? ""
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
    body: comment.body ?? ""
  }));
  return [...threadSignals, ...reviewBodySignals, ...reviewSignals, ...issueSignals];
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
