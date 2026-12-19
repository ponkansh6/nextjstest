#!/usr/bin/env bash
set -Eeuo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
readonly PROJECT_ROOT
APPROVED_REMOTE='git@github.com:ponkansh6/nextjstest.git'
readonly APPROVED_REMOTE
BRANCH='main'
readonly BRANCH

log() {
  printf '[dependency-maintenance] %s\n' "$*"
}

fail() {
  log "ERROR: $*" >&2
  exit 1
}

for command_name in git flock timeout node; do
  command -v "$command_name" >/dev/null || fail "$command_name is required"
done

export PATH="${HOME:?}/.local/bin:${PATH}"
command -v pnpm >/dev/null || fail 'pnpm is required'
export GIT_SSH_COMMAND='ssh -o BatchMode=yes -o ConnectTimeout=20'
export GIT_TERMINAL_PROMPT=0
export CI=true

COMMON_GIT_DIR="$(git -C "$PROJECT_ROOT" rev-parse --path-format=absolute --git-common-dir)"
readonly COMMON_GIT_DIR
exec 9>"$COMMON_GIT_DIR/dependency-maintenance.lock"
flock -n 9 || fail 'another maintenance run is already active'

WORK_DIR="$(mktemp -d "$PROJECT_ROOT/.dependency-maintenance.XXXXXX")"
readonly WORK_DIR
cleanup() {
  rm -rf -- "$WORK_DIR"
}
trap cleanup EXIT
mkdir "$WORK_DIR/tmp"
export TMPDIR="$WORK_DIR/tmp"

log "Cloning $BRANCH from the approved repository"
git clone --quiet --single-branch --branch "$BRANCH" "$APPROVED_REMOTE" "$WORK_DIR/repo"
cd "$WORK_DIR/repo"
FETCH_URL="$(git remote get-url origin)"
PUSH_URL="$(git remote get-url --push origin)"
[[ "$FETCH_URL" == "$APPROVED_REMOTE" && "$PUSH_URL" == "$APPROVED_REMOTE" ]] || \
  fail 'clone fetch and push URLs must match the approved repository'

audit_report() {
  local report_file="$1"
  local exit_code="$2"
  node - "$report_file" "$exit_code" <<'NODE'
const fs = require('node:fs');
const [file, statusText] = process.argv.slice(2);
let report;
try {
  report = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch {
  console.error('[dependency-maintenance] audit returned invalid JSON');
  process.exit(2);
}

const counts = report?.metadata?.vulnerabilities;
if (!counts || !['info', 'low', 'moderate', 'high', 'critical'].every((key) => Number.isInteger(counts[key]))) {
  console.error('[dependency-maintenance] audit JSON did not include vulnerability counts');
  process.exit(2);
}

const auditExit = Number(statusText);
const total = counts.info + counts.low + counts.moderate + counts.high + counts.critical;
if (![0, 1].includes(auditExit)) {
  console.error(`[dependency-maintenance] audit failed with exit code ${auditExit}`);
  process.exit(2);
}

console.log(`[dependency-maintenance] audit findings: ${total} total, ${counts.high} high, ${counts.critical} critical`);
NODE
}

run_audit() {
  local label="$1"
  local report_file="$WORK_DIR/audit-${label}.json"
  local exit_code=0
  log "Running $label dependency audit"
  timeout 30s pnpm audit --json >"$report_file" 2>/dev/null || exit_code=$?
  [[ "$exit_code" -eq 0 || "$exit_code" -eq 1 ]] || fail "$label audit failed or timed out (exit $exit_code)"
  audit_report "$report_file" "$exit_code" || fail "$label audit could not be verified"
}

assert_only_lockfile_modified() {
  local label="$1"
  local status
  status="$(git status --porcelain=v1 --untracked-files=all)" || fail "could not inspect $label output"
  if [[ -n "$status" && "$status" != ' M pnpm-lock.yaml' && "$status" != 'M  pnpm-lock.yaml' && "$status" != 'MM pnpm-lock.yaml' ]]; then
    fail "unexpected $label output: $status"
  fi
  printf '%s' "$status"
}

run_audit before-upgrade

log 'Updating dependencies within the existing manifest ranges'
timeout 10m pnpm update --no-save

git diff --check || fail 'dependency update produced whitespace errors'
status="$(assert_only_lockfile_modified 'dependency update')" || fail 'could not verify dependency update output'

if [[ -z "$status" ]]; then
  log 'No compatible dependency updates are available'
  exit 0
fi

[[ -f pnpm-lock.yaml ]] || fail 'pnpm-lock.yaml is missing after update'
log 'Installing and preparing the updated dependency tree'
timeout 10m pnpm install --frozen-lockfile
HOOKS_PATH="$(git config --get core.hooksPath || true)"
[[ "$HOOKS_PATH" == '.husky/_' ]] || fail 'Husky hooks are not configured in the clone'
[[ -x .husky/_/pre-commit && -x .husky/_/pre-push ]] || fail 'Husky hook shims are unavailable'
[[ -f .husky/pre-commit && -f .husky/pre-push ]] || fail 'project Git hooks are unavailable'

run_audit after-upgrade

log 'Running the repository security gate'
pnpm run security-check

assert_only_lockfile_modified 'security gate'

git add -- pnpm-lock.yaml
staged_files="$(git diff --cached --name-only)" || fail 'could not inspect staged files'
if [[ -z "$staged_files" ]]; then
  log 'No lockfile changes remain after installation'
  exit 0
fi
[[ "$staged_files" == 'pnpm-lock.yaml' ]] || fail 'only pnpm-lock.yaml may be committed'

log 'Committing through the repository pre-commit hook'
git commit -m 'chore(deps): update compatible dependencies'

committed_files="$(git diff-tree --no-commit-id --name-only -r HEAD)" || fail 'could not inspect committed files'
[[ "$committed_files" == 'pnpm-lock.yaml' ]] || fail 'commit contains unexpected files'
status="$(git status --porcelain=v1 --untracked-files=all)" || fail 'could not inspect post-commit working tree'
[[ -z "$status" ]] || fail "working tree changed during commit: $status"

log 'Pushing through the repository pre-push checks'
if [[ -f "$PROJECT_ROOT/.env.local" ]]; then
  ln -s "$PROJECT_ROOT/.env.local" .env.local
fi
git push origin "HEAD:refs/heads/$BRANCH"
log "Dependency update passed repository hooks and was pushed to origin/$BRANCH"
