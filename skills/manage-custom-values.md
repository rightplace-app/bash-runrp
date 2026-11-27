# Manage a Script's Custom Values

A Bash Run variable carries **two** stored values plus an optional per-run one. Get them right and a run does what the user expects; get them wrong and you either clobber a default or run with a stale value. Read the current state with `@rightplace/bash-run.getScript`, remember overrides with `@rightplace/bash-run.setScriptValues`, and clear them with `@rightplace/bash-run.resetScriptValues`.

## The three layers (this is the whole skill)

For a variable `target`:

1. **`default_value`** — set when the script is authored (`vars[].default_value`). Permanent. The fallback when nothing overrides it. Only `updateScript` changes it.
2. **`saved_value`** — the value the user last chose to reuse. `null` means "no override → use the default". An empty string `""` is a **real** override (the user deliberately cleared it), not "unset". Written by `setScriptValues`; cleared by `resetScriptValues`.
3. **Per-run `values`** — passed to `startRun` for **one run only**. Highest precedence, and it does **not** change `saved_value` or `default_value`.

Precedence at run time: **per-run `values` → `saved_value` (if not null) → `default_value`.**

So `setScriptValues` is "remember this for next time" and the `values` arg on `startRun` is "just for this one run". They are different operations; don't reach for one when the user means the other.

## When to use this skill

- The user says "always run this with target=prod from now on" → `setScriptValues` (persist).
- The user says "run it once with target=prod" → don't touch saved values; pass `values` to `startRun` (see `run-a-script-and-read-output`).
- The user says "put the inputs back to their defaults" → `resetScriptValues`.
- You need to show the user what a script will run with → `getScript` and compute the effective value per layer.

## Steps

1. **Read current state.** `@rightplace/bash-run.getScript` with `{ resourceId, scriptId }`. Each row in `vars[]` has `{ name, default_value, saved_value }`. The **effective** value is `saved_value ?? default_value`. Report it that way — don't show `default_value` when a `saved_value` exists.

2. **Persist an override.** `@rightplace/bash-run.setScriptValues` with `{ resourceId, scriptId, values: { <name>: <value>, … } }`. Only the names you pass are updated (each writes that variable's `saved_value`); unknown names are ignored; the defaults are untouched. Returns the full `vars[]`.

3. **Clear overrides.** `@rightplace/bash-run.resetScriptValues` with `{ resourceId, scriptId, names?: string[] }`. Pass `names` to reset a subset; omit it to reset **every** variable back to its default (sets `saved_value` to `null`). Returns the updated `vars[]`.

## Constraints

- **Never use `setScriptValues` when the user asked for a one-off run.** A one-off run's value belongs in `startRun`'s `values` arg. Persisting it changes what every future run starts from — a side effect the user didn't ask for.
- **Never overwrite `default_value` to "save" a value.** The default is the reset target; if you fold an override into it, "reset to default" silently becomes a no-op. Persisting goes through `saved_value` (via `setScriptValues`), full stop. Changing a default is a deliberate `updateScript` edit.
- Treat `saved_value: ""` as a genuine override (the user cleared the field), not as "no value". Only `null` means "fall back to default".
- These methods take variable **names**, not ids. A name that isn't declared on the script is ignored, not an error — so double-check spelling against `getScript` if a "saved" value doesn't take effect.
- `setScriptValues` / `resetScriptValues` are `bash_run:write` (recoverable, non-destructive).
