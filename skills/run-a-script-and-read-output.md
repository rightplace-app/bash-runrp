# Run a Script and Read Its Output

Execute a script with `@rightplace/bash-run.startRun` and read the result with `@rightplace/bash-run.getRun`. `startRun` is **fire-and-forget**: it returns a `runId` immediately and the process keeps running in the background. As an agent you don't get the live event stream the UI uses — you **poll `getRun`** until the run settles.

## When to use this skill

- The user says "run this script", "execute the deploy", "kick off the build".
- You need to run a saved script, optionally with one-off input values.
- The user asks "did it pass?" / "what did it output?" about a run you just started.
- Use `manage-custom-values` first if the user wants to *persist* new inputs; use this skill when the run's values are the stored ones or a one-off override.

## Before you can call `startRun`

`@rightplace/bash-run.startRun` runs arbitrary shell on the user's machine. It ships **disabled by default** (`safety:destructive`, `defaultEnabled: false`). If your call returns a permission / not-enabled error, tell the user the tool must be enabled for the agent first — do **not** try to route around it. Never run a script the user didn't ask you to run.

## The execution model (why polling, not waiting)

`startRun` does not wait for the script to finish — it can't, because a script may run for minutes and the method would time out. Instead:

1. It writes a `running` row and spawns the process.
2. It returns `{ runId, cwd, unbound }` in milliseconds.
3. Output accumulates in the background; the run ends as `success`, `failed`, or `cancelled`.

So the agent flow is: **`startRun` → poll `getRun` until `status !== "running"` → read `log` + `exit_code`.**

## Steps

1. **Pick the values.** By default the run uses each variable's `saved_value ?? default_value`. To override **just this run**, pass `values: { <name>: <value> }` — this does **not** change the stored values (that's `setScriptValues`; see `manage-custom-values`). Read the current values with `@rightplace/bash-run.getScript` if you need to show the user what it will run with.

2. **Start the run.** `@rightplace/bash-run.startRun` with `{ resourceId, scriptId, values? }`. Returns:
   - `runId` — use it for `getRun` / `cancelRun`.
   - `cwd` — the resolved working directory (useful to echo back).
   - `unbound` — placeholders in the body with no supplied value. **If non-empty, warn the user**: those `{{name}}` were left as literal text in the script, which is almost always a bug (an undeclared or misspelled variable).

3. **Poll for completion.** Call `@rightplace/bash-run.getRun` with `{ resourceId, runId }` and check `status`. While it's `running`, wait briefly and poll again. Use a sane cap (e.g. stop after a couple of minutes for a script you expected to be quick) and tell the user it's still running rather than blocking forever.

4. **Read the result.** Once settled, `getRun` returns:
   - `status` — `success` | `failed` | `cancelled` | `interrupted`.
   - `exit_code` — `0` on success; the process's code on failure; `null` if cancelled/interrupted.
   - `log` — the full transcript as plain text (stdout + stderr interleaved, in order).
   - `segments` — the same output as `[stream, text]` pairs, where `stream` is `0` (stdout) or `1` (stderr), if you need to separate them.
   Report `success`/`failure` with the exit code and the relevant tail of `log`.

5. **Cancel if needed.** `@rightplace/bash-run.cancelRun` with `{ resourceId, runId }` sends SIGTERM to the process group (SIGKILL after 3s). It returns `{ cancelled: false }` — a no-op, not an error — if the run already finished. The run then settles as `cancelled`.

## Statuses

- `success` — exit 0.
- `failed` — non-zero exit, or the process couldn't start (e.g. `bash` not found). The reason is in `log`.
- `cancelled` — killed via `cancelRun`.
- `interrupted` — the app/sidecar restarted mid-run and the process was lost. Not a script failure; offer to re-run.

## Constraints

- **Poll, don't assume.** `startRun` returning is **not** the script finishing — it means the script *started*. Reading `log`/`exit_code` before `status` leaves `running` gets you a partial log and a `null` exit code.
- **Never run without an explicit user ask.** `startRun` is destructive and opt-in for a reason. No speculative runs, no "let me just test it".
- Don't retry a `failed` run automatically. Surface the `log` and the exit code; a non-zero exit is information, not a transient error to paper over.
- One run per `startRun`. Starting a second run for the same script while one is active begins a genuinely separate run (each has its own `runId`); don't do that unless the user wants concurrent runs.
- `startRun` / `cancelRun` are `bash_run:execute`.
