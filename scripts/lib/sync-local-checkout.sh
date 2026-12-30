sync_local_checkout() {
  local project_root="$1" target_sha="$2" current_branch current_sha state_path target_file manifest_status
  local -a target_files=()
  local status_file entry path

  current_branch="$(git -C "$project_root" symbolic-ref --quiet --short HEAD 2>/dev/null || true)"
  if [[ "$current_branch" != "$BRANCH" ]]; then
    log "Local sync skipped: checkout is not on $BRANCH"
    return 0
  fi
  current_sha="$(git -C "$project_root" rev-parse HEAD)" || return 1
  if ! git -C "$project_root" fetch --quiet origin "$BRANCH"; then
    log "Local sync skipped: could not fetch origin/$BRANCH"
    return 0
  fi
  if ! git -C "$project_root" merge-base --is-ancestor "$target_sha" FETCH_HEAD 2>/dev/null; then
    log 'Local sync skipped: pushed commit is unavailable locally'
    return 0
  fi
  if ! git -C "$project_root" merge-base --is-ancestor "$current_sha" "$target_sha"; then
    log 'Local sync skipped: local branch contains commits outside the pushed history'
    return 0
  fi
  for state_path in MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD BISECT_START sequencer rebase-merge rebase-apply; do
    local operation_path
    operation_path="$(git -C "$project_root" rev-parse --path-format=absolute --git-path "$state_path")" || return 1
    if [[ -e "$operation_path" ]]; then
      log "Local sync skipped: Git operation is in progress ($state_path)"
      return 0
    fi
  done
  if [[ "$current_sha" == "$target_sha" ]]; then
    log 'Local branch already matches pushed history'
    return 0
  fi
  status_file="$(mktemp)" || return 1
  if ! git -C "$project_root" diff --no-renames --name-only -z "$current_sha" "$target_sha" >"$status_file"; then
    rm -f -- "$status_file"
    log 'Local sync skipped: could not inspect incoming changes'
    return 1
  fi
  mapfile -d '' -t target_files <"$status_file"
  if ! git -C "$project_root" status --porcelain=v1 --no-renames -z --untracked-files=all >"$status_file"; then
    rm -f -- "$status_file"
    log 'Local sync skipped: could not inspect local changes'
    return 0
  fi
  while IFS= read -r -d '' entry; do
    path="${entry:3}"
    for target_file in "${target_files[@]}"; do
      if [[ "$path" == "$target_file" ]]; then
        rm -f -- "$status_file"
        log "Local sync skipped: local changes overlap $target_file"
        return 0
      fi
    done
  done <"$status_file"
  rm -f -- "$status_file"
  if [[ "$(git -C "$project_root" symbolic-ref --quiet --short HEAD 2>/dev/null || true)" != "$BRANCH" || "$(git -C "$project_root" rev-parse HEAD)" != "$current_sha" ]]; then
    log 'Local sync skipped: checkout changed while preparing synchronization'
    return 0
  fi
  if ! git -C "$project_root" merge --ff-only --no-overwrite-ignore --no-autostash "$target_sha"; then
    log 'Local sync skipped: fast-forward was blocked by local Git state'
    return 0
  fi
  log "Local $BRANCH synchronized to $target_sha"
  for target_file in "${target_files[@]}"; do
    if [[ "$target_file" == pnpm-lock.yaml ]]; then
      if ! manifest_status="$(git -C "$project_root" status --porcelain=v1 --no-renames -- package.json pnpm-workspace.yaml)"; then
        log 'Local sync completed, but package manifest status could not be checked'
        return 1
      elif [[ -n "$manifest_status" ]]; then
        log 'Local install skipped: package manifests have local changes'
      elif ! (cd "$project_root" && timeout 10m pnpm install --frozen-lockfile); then
        log 'Local sync completed, but frozen-lockfile install failed'
        return 1
      fi
      break
    fi
  done
}
