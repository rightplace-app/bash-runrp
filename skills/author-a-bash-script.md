# Author a Bash Script

Create a runnable bash script in a Bash Run resource via `@rightplace/bash-run.createScript`. The body may reference inputs as `{{name}}`; each placeholder gets a matching entry in `vars[]` with a default value. Choose where it runs via the optional `folder`. Edit later with `@rightplace/bash-run.updateScript`.

## When to use this skill

- The user says "add a bash script that …", "save this command", "make a script to deploy / build / clean up …".
- You are setting up a Bash Run resource with one or more reusable scripts.
- The user wants to turn a one-off command they just ran into something they can re-run with different inputs.

## The one rule that matters: `{{name}}` ↔ `vars[]`

The script `body` is plain bash. Anywhere it needs a user-supplied value, write `{{name}}` (a shell identifier: letter/underscore first, then letters/digits/underscores). Every distinct `{{name}}` should have a row in `vars[]`:

```
vars: [{ name: "target", default_value: "staging" }]
```

- `name` is the bare placeholder — `target` for `{{target}}`, **no braces**.
- `default_value` is what fills in when nobody overrides it.
- A placeholder with **no** matching `vars[]` row is left **verbatim** in the executed script (`{{typo}}` runs as the literal text `{{typo}}`), so a mismatch shows up loudly rather than silently blanking. Declare every placeholder you write.
- Values are substituted as plain text (`echo {{target}}` with `staging` → `echo staging`) and are **also** exported as `RP_VAR_<name>` env vars, so a script that wants word-splitting safety can use `"$RP_VAR_target"` instead.

## Steps

1. **Locate the resource.** Require `resourceId`. If the user didn't give one, ask — a project can hold several Bash Run resources. Don't guess.

2. **Compose the body.** Write the bash. A login shell runs it (`bash -lc`), so the user's PATH/profile is available. Replace each user-supplied value with `{{name}}`.

3. **Declare the variables.** For every `{{name}}` in the body, add `{ name, default_value }` to `vars[]`. Pick sensible defaults — the value the user would most often run with.

4. **Decide the working directory (`folder`).** See `## Working directory` below. When unsure, omit it (runs in the project folder).

5. **Call `createScript`.** `@rightplace/bash-run.createScript` with `{ resourceId, name, description?, folder?, body?, vars? }`. Returns the created script with its `vars[]` (each now carrying `id`, `saved_value: null`, `sort_order`). Echo the name + resolved variable list back to the user.

6. **Edit instead of recreating.** To change an existing script use `@rightplace/bash-run.updateScript` with `{ resourceId, scriptId, … }` — omitted fields are left alone. **Passing `vars` replaces the whole list**: variables whose `name` survives keep their saved override; removed names lose it; renaming a variable is a delete + re-add (its saved override does not carry across the rename). Don't recreate a script to make a small edit — you'd lose its run history.

## Working directory

`folder` is optional and resolves at run time:

| `folder` | Runs in |
|---|---|
| omitted / `""` | the project folder |
| relative (`scripts/deploy`) | that path **under** the project folder |
| absolute (`/Users/me/app`) | itself |

If the resolved directory doesn't exist, `startRun` fails with `CWD_NOT_FOUND` before spawning — so prefer a relative path under the project unless the user names an absolute one.

## Constraints

- One script per `createScript` call. There is no bulk-create.
- Do **not** shell-escape values yourself when composing the body — substitution is intentionally literal so `echo {{a}}` behaves as written. If a value needs quoting, teach the user to write `"{{a}}"` (or use `"$RP_VAR_a"`) in the body.
- Declare every `{{name}}` in `vars[]`. Shipping a body with an undeclared placeholder is a bug the user will only notice in the run output.
- `createScript` / `updateScript` are `bash_run:write`. They mutate but are recoverable; they are **not** the destructive tier. Creating a script does not run it — that's `@rightplace/bash-run.startRun`, a separate, opt-in step.
- Setting a good `description` is worth it: it's what the user reads on the card and what `getResourceContext` surfaces to future agents.
