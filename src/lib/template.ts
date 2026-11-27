// applets/bash-run/src/lib/template.ts
//
// `{{variable}}` parsing + substitution. Pure — no ctx, no I/O — so the
// unit tests exercise it directly.
//
// Substitution is plain textual replacement, deliberately not shell-
// escaped: `echo {{a}}` with a = "hello world" must echo `hello world`.
// The script body and the variable values come from the same trust
// domain (the local user, running their own bash under their own uid),
// so there is no privilege boundary between them for escaping to defend.
// The agent-facing boundary is handled by permissions instead — see
// spec §4 and §8.
//
// Design: docs/superpowers/specs/2026-07-10-bash-run-applet-design.md §4

/** `{{ name }}` — optional inner whitespace, shell-identifier names. */
const PLACEHOLDER_RE = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

/** Env-var prefix under which every value is also exported to the child. */
export const ENV_PREFIX = "RP_VAR_";

/**
 * Every distinct placeholder in `body`, in first-appearance order.
 * Used by the editor modal to offer "add N detected variables".
 */
export function parseVariables(body: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of body.matchAll(PLACEHOLDER_RE)) {
    const name = m[1]!;
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

/**
 * Replace every `{{name}}` for which `values` holds an entry.
 *
 * Placeholders with no matching value are left **verbatim** rather than
 * blanked, so a typo (`{{naem}}`) shows up loudly in the output instead
 * of silently becoming an empty string.
 */
export function substitute(
  body: string,
  values: Record<string, string>,
): string {
  return body.replace(PLACEHOLDER_RE, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? values[name]! : whole,
  );
}

/** Placeholders referenced by the body that `values` does not supply. */
export function unboundVariables(
  body: string,
  values: Record<string, string>,
): string[] {
  return parseVariables(body).filter(
    (n) => !Object.prototype.hasOwnProperty.call(values, n),
  );
}

/**
 * `RP_VAR_<name>` env entries for the child process. Lets a script opt
 * into the word-splitting-safe form (`echo "$RP_VAR_a"`) when it wants
 * it, without giving up the natural `{{a}}` splice.
 */
export function toEnv(values: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) env[`${ENV_PREFIX}${k}`] = v;
  return env;
}

/**
 * Merge a script's variable rows into the value map a run should use:
 * `saved_value` when the user has overridden it, else `default_value`.
 * A `saved_value` of `""` is a real override (the user cleared the
 * field), so only `null` / `undefined` falls back to the default.
 */
export function effectiveValues(
  vars: Array<{ name: string; default_value: string; saved_value: string | null }>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const v of vars) out[v.name] = v.saved_value ?? v.default_value;
  return out;
}
