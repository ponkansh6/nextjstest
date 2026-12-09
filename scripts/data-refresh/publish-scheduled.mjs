#!/usr/bin/env node
import { spawn } from "node:child_process";
import { lstat, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const [mode, ...extraArgs] = process.argv.slice(2);
const pendingPushPath = path.join(root, ".data-refresh/scheduled-push-pending.json");

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function run(command, args, cwd, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", reject);
    child.once("close", (exitCode) => resolve({ exitCode, stdout, stderr }));
  });
}

async function git(args, { allowFailure = false } = {}) {
  const env = {
    ...process.env,
    CI: "true",
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "Never",
  };
  const sshCommand = process.env.GIT_SSH_COMMAND ?? "ssh";
  env.GIT_SSH_COMMAND = `${sshCommand} -o BatchMode=yes`;
  const result = await run("git", args, root, env);
  if (args[0] === "commit" || args[0] === "push") printCommandOutput(result);
  if (!allowFailure && result.exitCode !== 0) fail(`git-${args[0]}-failed`);
  return result;
}

function printCommandOutput(result) {
  if (result.stdout.trim()) process.stdout.write(result.stdout);
  if (result.stderr.trim()) process.stderr.write(result.stderr);
}

async function gitText(args) {
  const result = await git(args);
  return result.stdout.trim();
}

async function gitRaw(args) {
  const result = await git(args);
  return result.stdout;
}

async function requireCleanWorktree() {
  const status = await gitRaw(["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  if (status.length > 0) fail("worktree-not-clean");
}

async function installFrozenDependencies() {
  const result = await run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], root, {
    ...process.env,
    CI: "true",
    GIT_TERMINAL_PROMPT: "0",
  });
  printCommandOutput(result);
  if (result.exitCode !== 0) fail("frozen-dependency-install-failed");
}

function parseStatusPaths(status) {
  const records = status.split("\0").filter(Boolean);
  const paths = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    const change = record.slice(0, 2);
    const relative = record.slice(3);
    if (!relative || change.includes("R") || change.includes("C")) fail("unexpected-git-status");
    paths.push(relative);
  }
  return paths.sort();
}

function splitPaths(output) {
  return output.split("\0").filter(Boolean).sort();
}

async function readPendingPush() {
  try {
    const info = await lstat(pendingPushPath);
    if (!info.isFile() || info.isSymbolicLink()) fail("pending-push-file-invalid");
    const pending = JSON.parse(await readFile(pendingPushPath, "utf8"));
    if (
      pending?.version !== 1 ||
      !/^[a-f0-9]{40}$/.test(pending.commit) ||
      !/^[a-f0-9]{40}$/.test(pending.parent) ||
      !Array.isArray(pending.outputs) ||
      pending.outputs.some((output) => typeof output !== "string") ||
      new Set(pending.outputs).size !== pending.outputs.length
    )
      fail("pending-push-file-invalid");
    return pending;
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

async function writePendingPush(pending) {
  const directory = path.dirname(pendingPushPath);
  const directoryInfo = await lstat(directory);
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink())
    fail("pending-push-directory-invalid");
  await writeFile(pendingPushPath, `${JSON.stringify(pending)}\n`, {
    flag: "wx",
    mode: 0o600,
  });
}

async function removePendingPush() {
  const info = await lstat(pendingPushPath);
  if (!info.isFile() || info.isSymbolicLink()) fail("pending-push-file-invalid");
  await rm(pendingPushPath);
}

async function validatePendingCommit(pending, managedOutputs) {
  if (pending.outputs.some((output) => !managedOutputs.has(output)))
    fail("pending-push-outputs-invalid");
  const parent = await gitText(["rev-parse", `${pending.commit}^`]);
  const subject = await gitText(["show", "-s", "--format=%s", pending.commit]);
  const outputs = splitPaths(
    await gitRaw(["diff-tree", "--no-commit-id", "--name-only", "-r", "-z", pending.commit]),
  );
  if (
    parent !== pending.parent ||
    subject !== "Update e-Stat data" ||
    outputs.join("\0") !== [...pending.outputs].sort().join("\0")
  )
    fail("pending-push-commit-invalid");
}

async function resolvePendingPush(pending, managedOutputs) {
  await validatePendingCommit(pending, managedOutputs);
  const ancestry = await git(["merge-base", "--is-ancestor", pending.commit, "origin/main"], {
    allowFailure: true,
  });
  if (ancestry.exitCode === 0) {
    const head = await gitText(["rev-parse", "HEAD"]);
    const remote = await gitText(["rev-parse", "origin/main"]);
    if (head !== remote) fail("pending-push-main-not-synced");
    await removePendingPush();
    process.stdout.write(
      `${JSON.stringify({ status: "already-pushed", commit: pending.commit })}\n`,
    );
    return;
  }
  if (ancestry.exitCode !== 1) fail("pending-push-ancestry-check-failed");

  const head = await gitText(["rev-parse", "HEAD"]);
  const remote = await gitText(["rev-parse", "origin/main"]);
  if (head !== pending.commit || remote !== pending.parent) fail("pending-push-state-conflict");
  const pushResult = await git(["push", "origin", "main"], { allowFailure: true });
  if (pushResult.exitCode !== 0) {
    process.stderr.write(
      `push retry failed for scheduled commit ${pending.commit}; pending state was retained.\n`,
    );
    fail("git-push-retry-failed");
  }
  await removePendingPush();
  process.stdout.write(
    `${JSON.stringify({ status: "pushed", commit: pending.commit, outputs: pending.outputs })}\n`,
  );
}

function parseCliSummary(stdout) {
  const lines = stdout.trim().split("\n");
  let summary;
  try {
    summary = JSON.parse(lines.at(-1));
  } catch {
    fail("refresh-summary-invalid");
  }
  if (
    !summary ||
    typeof summary.status !== "string" ||
    typeof summary.mode !== "string" ||
    typeof summary.report !== "string" ||
    !/^\.data-refresh\/(?:reports\/)?[A-Za-z0-9._-]+\.json$/.test(summary.report)
  )
    fail("refresh-summary-invalid");
  return summary;
}

async function refresh(args, expectedMode) {
  const cliPath = path.join(root, "scripts/data-refresh/cli.mjs");
  const result = await run(process.execPath, [cliPath, ...args], root, {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "Never",
  });
  if (result.exitCode !== 0) {
    if (result.stderr.trim()) process.stderr.write(`${result.stderr.trim()}\n`);
    fail(`refresh-${expectedMode}-failed`);
  }
  const summary = parseCliSummary(result.stdout);
  if (summary.mode !== expectedMode) fail("refresh-mode-mismatch");
  return summary;
}

async function check() {
  const summary = await refresh(["--check"], "check");
  if (summary.status !== "validated") fail("refresh-check-not-validated");
  process.stdout.write(`${JSON.stringify({ status: "checked", report: summary.report })}\n`);
}

async function publish() {
  if ((await gitText(["branch", "--show-current"])) !== "main") fail("branch-is-not-main");
  if (
    (await gitText(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"])) !==
    "origin/main"
  )
    fail("upstream-is-not-origin-main");
  await requireCleanWorktree();
  const pendingPush = await readPendingPush();

  await git(["fetch", "origin"]);
  await git(["merge", "--ff-only", "origin/main"]);
  await requireCleanWorktree();
  const baseCommit = await gitText(["rev-parse", "HEAD"]);
  const remoteCommit = await gitText(["rev-parse", "origin/main"]);
  if (!pendingPush && baseCommit !== remoteCommit) fail("main-not-synced-with-origin");
  await installFrozenDependencies();
  await requireCleanWorktree();

  const { registry } = await import(
    pathToFileURL(path.join(root, "scripts/data-refresh/registry/index.mjs")).href
  );
  const managedOutputs = new Set(registry.sources.flatMap((source) => source.outputs));
  if (pendingPush) {
    await resolvePendingPush(pendingPush, managedOutputs);
    return;
  }

  const summary = await refresh([], "publish");
  if (summary.status === "unchanged") {
    await requireCleanWorktree();
    process.stdout.write(`${JSON.stringify({ status: "unchanged", report: summary.report })}\n`);
    return;
  }
  if (summary.status !== "published") fail("refresh-publish-not-published");

  const reportPath = path.join(root, summary.report);
  const reportInfo = await lstat(reportPath);
  if (!reportInfo.isFile() || reportInfo.isSymbolicLink()) fail("publish-report-invalid");
  const report = JSON.parse(await readFile(reportPath, "utf8"));
  if (
    report.status !== summary.status ||
    report.mode !== "publish" ||
    !Array.isArray(report.outputsPublished)
  )
    fail("published-outputs-missing");
  const publishedOutputs = report.outputsPublished;
  if (
    publishedOutputs.some((output) => typeof output !== "string" || !managedOutputs.has(output)) ||
    new Set(publishedOutputs).size !== publishedOutputs.length
  )
    fail("published-output-not-managed");

  const reportedOutputs = new Set(publishedOutputs);
  const actualOutputs = parseStatusPaths(
    await gitRaw(["status", "--porcelain=v1", "-z", "--untracked-files=all"]),
  );
  if (actualOutputs.length === 0) {
    process.stdout.write(`${JSON.stringify({ status: "unchanged", report: summary.report })}\n`);
    return;
  }
  if (actualOutputs.some((output) => !managedOutputs.has(output) || !reportedOutputs.has(output)))
    fail("worktree-diff-outside-published-outputs");

  await git(["add", "--", ...actualOutputs]);
  const stagedOutputs = splitPaths(await gitRaw(["diff", "--cached", "--name-only", "-z"]));
  const unstagedOutputs = splitPaths(await gitRaw(["diff", "--name-only", "-z"]));
  if (stagedOutputs.join("\0") !== actualOutputs.join("\0") || unstagedOutputs.length > 0)
    fail("staged-diff-does-not-match-published-outputs");

  const stagedTree = await gitText(["write-tree"]);
  await git(["commit", "-m", "Update e-Stat data"]);
  const commit = await gitText(["rev-parse", "HEAD"]);
  const parent = await gitText(["rev-parse", "HEAD^"]);
  const committedTree = await gitText(["rev-parse", "HEAD^{tree}"]);
  const subject = await gitText(["show", "-s", "--format=%s", "HEAD"]);
  const committedOutputs = splitPaths(
    await gitRaw(["diff-tree", "--no-commit-id", "--name-only", "-r", "-z", "HEAD"]),
  );
  if (
    parent !== baseCommit ||
    committedTree !== stagedTree ||
    subject !== "Update e-Stat data" ||
    committedOutputs.join("\0") !== actualOutputs.join("\0")
  )
    fail("commit-does-not-match-published-outputs");
  await requireCleanWorktree();

  await writePendingPush({ version: 1, commit, parent, outputs: actualOutputs });
  const pushResult = await git(["push", "origin", "main"], { allowFailure: true });
  if (pushResult.exitCode !== 0) {
    process.stderr.write(
      `push failed; scheduled commit ${commit} remains marked for a guarded retry.\n`,
    );
    fail("git-push-failed");
  }
  await removePendingPush();
  process.stdout.write(`${JSON.stringify({ status: "pushed", commit, outputs: actualOutputs })}\n`);
}

async function main() {
  if (extraArgs.length > 0 || !["--check", "--publish"].includes(mode))
    fail("usage: node scripts/data-refresh/publish-scheduled.mjs --check|--publish");
  const repositoryRoot = await gitText(["rev-parse", "--show-toplevel"]);
  if (path.resolve(repositoryRoot) !== path.resolve(root)) fail("cwd-not-checkout-root");
  if (mode === "--check") {
    await check();
    return;
  }
  await publish();
}

main().catch((error) => {
  process.stderr.write(`scheduled data refresh failed (${error?.code ?? "failed"}).\n`);
  process.exitCode = 1;
});
