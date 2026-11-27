# Review Run History

Every run of a script is recorded. List them with `@rightplace/bash-run.listRuns`, read one in full with `@rightplace/bash-run.getRun`, keep an important one with `@rightplace/bash-run.pinRun`, and remove one with `@rightplace/bash-run.deleteRun`.

## When to use this skill

- The user asks "did that script pass last time?", "show me the last run", "what did the deploy output?".
- The user wants to keep a run around ("save that run") or clear out old runs.
- You need to check the outcome of a run you started earlier (see `run-a-script-and-read-output` for the live poll; this skill is for after the fact).

## Retention: pinning and pruning

- Runs are kept **newest-first**, and unpinned runs are auto-pruned to the most recent **50 per script** after each completion.
- **Pinning** a run (`pinRun` with `pinned: true`) exempts it from that prune — this is the "save into history" action. Pin a run the user wants to keep before it ages past the 50-run window.
- Pinning doesn't change the run's output or status; it only protects it from pruning.

## Steps

1. **List runs.** `@rightplace/bash-run.listRuns` with `{ resourceId, scriptId, limit? }` (`limit` defaults to 50, max 200). Returns run **summaries** newest-first — `{ id, status, exit_code, cwd, values_json, started_at, finished_at, is_pinned }` — **without** the log (logs can be large). Use this for "which runs happened and how did they end".

2. **Read one run's output.** `@rightplace/bash-run.getRun` with `{ resourceId, runId }`. Adds `log` (full plain-text transcript) and `segments` (`[stream, text]` pairs; `0` = stdout, `1` = stderr) to the summary fields. `values_json` is a JSON string of the variable values that run used — parse it to show "ran with target=prod". Returns `null` if the run id is unknown.

3. **Pin / unpin.** `@rightplace/bash-run.pinRun` with `{ resourceId, runId, pinned? }` (`pinned` defaults to `true`). Returns the updated summary. Unpin with `pinned: false`.

4. **Delete a run.** `@rightplace/bash-run.deleteRun` with `{ resourceId, runId }`. Removes the run and its stored output. It **refuses while the run is still active** (`RUN_ACTIVE`) — cancel it first via `cancelRun` if you truly mean to stop and discard it.

## Constraints

- `listRuns` intentionally omits the log. Don't try to read output from a summary — call `getRun` for the specific `runId`.
- `deleteRun` is destructive and ships **disabled by default** (`safety:destructive`, `defaultEnabled: false`) — only act on an explicit user instruction naming the run(s), and expect a not-enabled error until the user enables it for the agent. Never bulk-delete history to "clean up" without being asked.
- Don't delete to free space — pruning already caps unpinned runs at 50 per script. Deletion is for runs the user explicitly wants gone.
- A `null` from `getRun` means the run was pruned or never existed — don't retry with a different id; re-list to see what's actually there.
- `listRuns` / `getRun` are `bash_run:read`; `pinRun` is `bash_run:write`; `deleteRun` is `bash_run:write`.
