#!/usr/bin/env bash
set -Eeuo pipefail

BRANCH=main
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TEST_ROOT="$(mktemp -d)"
trap 'rm -rf -- "$TEST_ROOT"' EXIT

source "$REPO_ROOT/scripts/lib/sync-local-checkout.sh"
log() { printf '[test] %s\n' "$*"; }

fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }
assert_equal() { [[ "$1" == "$2" ]] || fail "$3 (expected '$2', got '$1')"; }
assert_contains() { [[ "$1" == *"$2"* ]] || fail "$3"; }

make_fixture() {
  local name="$1" dir="$TEST_ROOT/$1"
  mkdir -p "$dir"
  git init --bare --quiet -b "$BRANCH" "$dir/remote.git"
  git init --quiet -b "$BRANCH" "$dir/seed"
  git -C "$dir/seed" config user.name 'Sync test'
  git -C "$dir/seed" config user.email 'sync-test@example.invalid'
  printf 'old\n' >"$dir/seed/pnpm-lock.yaml"
  printf 'base\n' >"$dir/seed/keep.txt"
  git -C "$dir/seed" add .
  git -C "$dir/seed" commit --quiet -m base
  git -C "$dir/seed" remote add origin "$dir/remote.git"
  git -C "$dir/seed" push --quiet -u origin "$BRANCH"
  git clone --quiet "$dir/remote.git" "$dir/local"
  git -C "$dir/local" config user.name 'Sync test'
  git -C "$dir/local" config user.email 'sync-test@example.invalid'
  printf 'new\n' >"$dir/seed/pnpm-lock.yaml"
  git -C "$dir/seed" commit --quiet -am update
  git -C "$dir/seed" push --quiet
  git -C "$dir/remote.git" rev-parse "refs/heads/$BRANCH" >"$dir/target"
}

make_fixture clean
clean_target="$(cat "$TEST_ROOT/clean/target")"
mkdir -p "$TEST_ROOT/bin"
cat >"$TEST_ROOT/bin/pnpm" <<'EOF'
#!/usr/bin/env bash
[[ "$*" == "install --frozen-lockfile" ]] || exit 2
touch "$PWD/.install-called"
exit "${PNPM_TEST_EXIT:-0}"
EOF
chmod +x "$TEST_ROOT/bin/pnpm"
export PATH="$TEST_ROOT/bin:$PATH"
PATH="$TEST_ROOT/bin:$PATH" sync_local_checkout "$TEST_ROOT/clean/local" "$clean_target" >"$TEST_ROOT/clean/output"
assert_equal "$(git -C "$TEST_ROOT/clean/local" rev-parse HEAD)" "$clean_target" 'clean checkout did not advance'
assert_equal "$(git -C "$TEST_ROOT/clean/local" show HEAD:pnpm-lock.yaml)" 'new' 'lockfile did not update'

[[ -f "$TEST_ROOT/clean/local/.install-called" ]] || fail 'install did not run'

make_fixture manifest
printf 'local work\n' >"$TEST_ROOT/manifest/local/package.json"
sync_local_checkout "$TEST_ROOT/manifest/local" "$(cat "$TEST_ROOT/manifest/target")" >"$TEST_ROOT/manifest/output"
assert_equal "$(git -C "$TEST_ROOT/manifest/local" rev-parse HEAD)" "$(cat "$TEST_ROOT/manifest/target")" 'manifest edit blocked sync'
[[ ! -e "$TEST_ROOT/manifest/local/.install-called" ]] || fail 'install ran with edited manifest'

make_fixture rebase
mkdir "$TEST_ROOT/rebase/local/.git/rebase-merge"
before="$(git -C "$TEST_ROOT/rebase/local" rev-parse HEAD)"
sync_local_checkout "$TEST_ROOT/rebase/local" "$(cat "$TEST_ROOT/rebase/target")" >"$TEST_ROOT/rebase/output"
assert_equal "$(git -C "$TEST_ROOT/rebase/local" rev-parse HEAD)" "$before" 'active rebase should skip sync'

make_fixture subsequent
git -C "$TEST_ROOT/subsequent/seed" commit --quiet --allow-empty -m later
git -C "$TEST_ROOT/subsequent/seed" push --quiet
sync_local_checkout "$TEST_ROOT/subsequent/local" "$(cat "$TEST_ROOT/subsequent/target")" >"$TEST_ROOT/subsequent/output"
assert_equal "$(git -C "$TEST_ROOT/subsequent/local" rev-parse HEAD)" "$(cat "$TEST_ROOT/subsequent/target")" 'sync went beyond pushed commit'

make_fixture unrelated
unrelated_target="$(cat "$TEST_ROOT/unrelated/target")"
printf 'local work\n' >"$TEST_ROOT/unrelated/local/keep.txt"
PATH="$TEST_ROOT/bin:$PATH" sync_local_checkout "$TEST_ROOT/unrelated/local" "$unrelated_target" >"$TEST_ROOT/unrelated/output"
assert_equal "$(git -C "$TEST_ROOT/unrelated/local" rev-parse HEAD)" "$unrelated_target" 'unrelated change blocked sync'
assert_equal "$(cat "$TEST_ROOT/unrelated/local/keep.txt")" 'local work' 'unrelated local work was lost'

make_fixture staged-unrelated
staged_target="$(cat "$TEST_ROOT/staged-unrelated/target")"
printf 'staged work\n' >"$TEST_ROOT/staged-unrelated/local/keep.txt"
git -C "$TEST_ROOT/staged-unrelated/local" add keep.txt
PATH="$TEST_ROOT/bin:$PATH" sync_local_checkout "$TEST_ROOT/staged-unrelated/local" "$staged_target" >"$TEST_ROOT/staged-unrelated/output"
assert_equal "$(git -C "$TEST_ROOT/staged-unrelated/local" rev-parse HEAD)" "$staged_target" 'unrelated staged change blocked sync'
assert_equal "$(git -C "$TEST_ROOT/staged-unrelated/local" show :keep.txt)" 'staged work' 'unrelated staged work was lost'

make_fixture overlap
overlap_target="$(cat "$TEST_ROOT/overlap/target")"
overlap_head="$(git -C "$TEST_ROOT/overlap/local" rev-parse HEAD)"
printf 'local lock edit\n' >"$TEST_ROOT/overlap/local/pnpm-lock.yaml"
sync_local_checkout "$TEST_ROOT/overlap/local" "$overlap_target" >"$TEST_ROOT/overlap/output"
assert_equal "$(git -C "$TEST_ROOT/overlap/local" rev-parse HEAD)" "$overlap_head" 'overlapping edit should skip branch update'
assert_equal "$(cat "$TEST_ROOT/overlap/local/pnpm-lock.yaml")" 'local lock edit' 'overlapping local edit was lost'

make_fixture staged-overlap
staged_overlap_target="$(cat "$TEST_ROOT/staged-overlap/target")"
printf 'staged lock edit\n' >"$TEST_ROOT/staged-overlap/local/pnpm-lock.yaml"
git -C "$TEST_ROOT/staged-overlap/local" add pnpm-lock.yaml
printf 'unstaged lock edit\n' >>"$TEST_ROOT/staged-overlap/local/pnpm-lock.yaml"
staged_overlap_head="$(git -C "$TEST_ROOT/staged-overlap/local" rev-parse HEAD)"
sync_local_checkout "$TEST_ROOT/staged-overlap/local" "$staged_overlap_target" >"$TEST_ROOT/staged-overlap/output"
assert_equal "$(git -C "$TEST_ROOT/staged-overlap/local" rev-parse HEAD)" "$staged_overlap_head" 'staged and unstaged overlap should skip sync'
assert_equal "$(cat "$TEST_ROOT/staged-overlap/local/pnpm-lock.yaml")" $'staged lock edit\nunstaged lock edit' 'staged or unstaged overlapping work was lost'

make_fixture ahead
ahead_target="$(cat "$TEST_ROOT/ahead/target")"
printf 'own commit\n' >"$TEST_ROOT/ahead/local/own.txt"
git -C "$TEST_ROOT/ahead/local" add own.txt
git -C "$TEST_ROOT/ahead/local" commit --quiet -m own
ahead_head="$(git -C "$TEST_ROOT/ahead/local" rev-parse HEAD)"
sync_local_checkout "$TEST_ROOT/ahead/local" "$ahead_target" >"$TEST_ROOT/ahead/output"
assert_equal "$(git -C "$TEST_ROOT/ahead/local" rev-parse HEAD)" "$ahead_head" 'local-only commit should skip sync'

make_fixture branch
branch_target="$(cat "$TEST_ROOT/branch/target")"
git -C "$TEST_ROOT/branch/local" checkout --quiet -b work
branch_head="$(git -C "$TEST_ROOT/branch/local" rev-parse HEAD)"
sync_local_checkout "$TEST_ROOT/branch/local" "$branch_target" >"$TEST_ROOT/branch/output"
assert_equal "$(git -C "$TEST_ROOT/branch/local" rev-parse HEAD)" "$branch_head" 'non-target branch should skip sync'

make_fixture in-progress
progress_target="$(cat "$TEST_ROOT/in-progress/target")"
progress_head="$(git -C "$TEST_ROOT/in-progress/local" rev-parse HEAD)"
git -C "$TEST_ROOT/in-progress/local" rev-parse HEAD >"$TEST_ROOT/in-progress/local/.git/MERGE_HEAD"
sync_local_checkout "$TEST_ROOT/in-progress/local" "$progress_target" >"$TEST_ROOT/in-progress/output"
assert_equal "$(git -C "$TEST_ROOT/in-progress/local" rev-parse HEAD)" "$progress_head" 'active merge should skip sync'

make_fixture unavailable
unavailable_head="$(git -C "$TEST_ROOT/unavailable/local" rev-parse HEAD)"
sync_local_checkout "$TEST_ROOT/unavailable/local" 'ffffffffffffffffffffffffffffffffffffffff' >"$TEST_ROOT/unavailable/output"
assert_equal "$(git -C "$TEST_ROOT/unavailable/local" rev-parse HEAD)" "$unavailable_head" 'unavailable target SHA should skip sync'

make_fixture install-failure
failure_target="$(cat "$TEST_ROOT/install-failure/target")"
set +e
PATH="$TEST_ROOT/bin:$PATH" PNPM_TEST_EXIT=1 sync_local_checkout "$TEST_ROOT/install-failure/local" "$failure_target" >"$TEST_ROOT/install-failure/output"
failure_status=$?
set -e
assert_equal "$failure_status" '1' 'install failure was not reported'
assert_equal "$(git -C "$TEST_ROOT/install-failure/local" rev-parse HEAD)" "$failure_target" 'push update should remain applied after install failure'
assert_contains "$(cat "$TEST_ROOT/install-failure/output")" 'install failed' 'install failure was not logged'

printf 'dependency-maintenance sync fixtures passed\n'
