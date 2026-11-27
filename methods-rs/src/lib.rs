//! `@rightplace/bash-run` methods in Rust (profile `portable-wasm-v1`).
//!
//! A port of the Node sidecar entry (`../src/index.node.ts`) and its methods
//! (`../src/methods/*.ts`, `../src/lib/*.ts`). The sidecar ran this Applet in
//! the shared realm, so `ctx.invoke` becomes the `core.invoke` bridge and the
//! SDK calls become the op rows `host-ctx.ts` sent (`dbMigrate`, `dbQuery`,
//! `dbExecute`, `eventEmit`, `search.index`, `log`).
//!
//! The process engine (`runner.ts`: `spawn("bash", ["-lc", body])`, a
//! process group, 60 ms / 8 KiB output batches, SIGTERM then SIGKILL after
//! 3 s) is Core's P1 (`process.start` / `process.kill` / `process.status` /
//! `process.list`, desktop-design.md §23.3.9 "As built: P1"). What `settle()`
//! did when the child closed is the new method `settleRun`, which Core calls
//! once as the process's `onExit` handler.
//!
//! The Zod params/returns checks are reproduced as `METHOD_VALIDATION_FAILED`
//! failures with the SDK's message; `ctx.fail(code)` becomes
//! `MethodError::coded(code, "AppletMethodError(<code>)")`.

mod js;
#[cfg(test)]
mod tests;

use rp_applet_guest::{Ctx, MethodError, OpError};
use serde_json::{json, Map, Value};

rp_applet_guest::methods! {
    health => health,
    getResourceContext => get_resource_context,
    initResource => init_resource,
    listScripts => list_scripts,
    getScript => get_script,
    createScript => create_script,
    updateScript => update_script,
    deleteScript => delete_script,
    setScriptValues => set_script_values,
    resetScriptValues => reset_script_values,
    startRun => start_run,
    cancelRun => cancel_run,
    listRuns => list_runs,
    getRun => get_run,
    pinRun => pin_run,
    deleteRun => delete_run,
    settleRun => settle_run,
}

type R = Result<Value, MethodError>;

pub(crate) const APPLET_ID: &str = "@rightplace/bash-run";
const DB_FILENAME: &str = "bash.db";
const MIGRATION_ID: &str = "001-init";
const MIGRATION_SQL: &str = include_str!("schema-001-init.sql");
const RUN_HISTORY_LIMIT: i64 = 50;
/// `lib/log.ts` `MAX_LOG_CHARS`, in UTF-16 code units.
const MAX_LOG_CHARS: usize = 512 * 1024;
/// The truncation notice `truncateSegments` appends
/// (`max.toLocaleString()` is `524,288` in Node's default locale).
const TRUNCATION_NOTICE: &str = "\n[output truncated at 524,288 characters]\n";
/// `searchPush.ts` `MAX_BODY`, in UTF-16 code units.
const MAX_BODY: usize = 8000;
/// The P1 declaration that runs a script (`portable.processes`).
const PROCESS_ID: &str = "script";
const SETTLE_METHOD: &str = "@rightplace/bash-run.settleRun";
/// Core keeps the head of the output up to this many bytes. Three bytes per
/// UTF-16 unit covers `MAX_LOG_CHARS` units of any text, so `settleRun` can
/// cut at exactly `MAX_LOG_CHARS` units as `truncateSegments` did.
const RETAIN_BYTES: usize = 3 * MAX_LOG_CHARS;
const RUN_STATUSES: [&str; 5] = ["running", "success", "failed", "cancelled", "interrupted"];

// ---------------------------------------------------------------------------
// Time and ids: the runner's clock and random source, overridable in tests.

#[cfg(not(test))]
fn now() -> i64 {
    rp_applet_guest::now_ms() as i64
}
#[cfg(not(test))]
fn new_uuid() -> String {
    rp_applet_guest::uuid_v4()
}
#[cfg(test)]
thread_local! {
    pub(crate) static TEST_NOW: std::cell::Cell<i64> = const { std::cell::Cell::new(0) };
    pub(crate) static TEST_UUIDS: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(Vec::new()) };
}
#[cfg(test)]
fn now() -> i64 {
    TEST_NOW.with(|n| n.get())
}
#[cfg(test)]
fn new_uuid() -> String {
    TEST_UUIDS.with(|u| {
        let mut u = u.borrow_mut();
        if u.is_empty() {
            "00000000-0000-4000-8000-000000000000".to_owned()
        } else {
            u.remove(0)
        }
    })
}

// ---------------------------------------------------------------------------
// Errors.

fn params_invalid() -> MethodError {
    MethodError::coded("METHOD_VALIDATION_FAILED", "Validation failed for params")
}

fn returns_invalid() -> MethodError {
    MethodError::coded("METHOD_VALIDATION_FAILED", "Validation failed for returns")
}

/// `ctx.fail(code, details)` on the host ctx.
fn fail(code: &str) -> MethodError {
    MethodError::coded(code, format!("AppletMethodError({code})"))
}

/// `String(err)` of the Error a rejected host call threw.
fn error_text(error: &MethodError) -> String {
    format!("Error: {}", error.message)
}

/// A JavaScript number as JSON (integral values without a fraction).
fn num(f: f64) -> Value {
    if f.fract() == 0.0 && f.abs() < 9.0e15 {
        json!(f as i64)
    } else {
        serde_json::Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null)
    }
}

// ---------------------------------------------------------------------------
// Zod-style parameter checks.

type Obj = Map<String, Value>;

/// `z.object(...)` (absent params count as `{}`).
fn object(params: &Value) -> Result<Obj, MethodError> {
    match params {
        Value::Null => Ok(Map::new()),
        Value::Object(o) => Ok(o.clone()),
        _ => Err(params_invalid()),
    }
}

fn req_str(o: &Obj, key: &str) -> Result<String, MethodError> {
    o.get(key).and_then(Value::as_str).map(str::to_owned).ok_or_else(params_invalid)
}

fn opt_str(o: &Obj, key: &str) -> Result<Option<String>, MethodError> {
    match o.get(key) {
        None => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.clone())),
        Some(_) => Err(params_invalid()),
    }
}

/// `z.record(z.string(), z.string())`.
fn str_record(v: &Value) -> Result<Obj, MethodError> {
    match v {
        Value::Object(o) if o.values().all(Value::is_string) => Ok(o.clone()),
        _ => Err(params_invalid()),
    }
}

/// `VAR_NAME`: `^[A-Za-z_][A-Za-z0-9_]*$`.
fn is_var_name(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_alphabetic() || c == '_') && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// `z.array(VarInput)`: `{ name: VAR_NAME, default_value: string = "" }`.
fn var_inputs(v: &Value) -> Result<Vec<(String, String)>, MethodError> {
    let Value::Array(items) = v else { return Err(params_invalid()) };
    let mut out = Vec::new();
    for item in items {
        let Value::Object(o) = item else { return Err(params_invalid()) };
        let name = req_str(o, "name")?;
        if !is_var_name(&name) {
            return Err(params_invalid());
        }
        let default_value = opt_str(o, "default_value")?.unwrap_or_default();
        out.push((name, default_value));
    }
    Ok(out)
}

// ---------------------------------------------------------------------------
// Return shapes (the Zod `returns` parse keeps the schema's keys, in order).

#[derive(Clone, Copy)]
enum Kind {
    Str,
    Int,
    NullInt,
    NullStr,
    Bool,
    Status,
}

const SCRIPT_SHAPE: &[(&str, Kind)] = &[
    ("id", Kind::Str),
    ("name", Kind::Str),
    ("description", Kind::Str),
    ("folder", Kind::Str),
    ("body", Kind::Str),
    ("sort_order", Kind::Int),
    ("created_at", Kind::Int),
    ("updated_at", Kind::Int),
];
const VAR_SHAPE: &[(&str, Kind)] = &[
    ("id", Kind::Str),
    ("script_id", Kind::Str),
    ("name", Kind::Str),
    ("default_value", Kind::Str),
    ("saved_value", Kind::NullStr),
    ("sort_order", Kind::Int),
];
const RUN_SUMMARY_SHAPE: &[(&str, Kind)] = &[
    ("id", Kind::Str),
    ("script_id", Kind::Str),
    ("status", Kind::Status),
    ("exit_code", Kind::NullInt),
    ("cwd", Kind::Str),
    ("values_json", Kind::Str),
    ("started_at", Kind::Int),
    ("finished_at", Kind::NullInt),
    ("is_pinned", Kind::Bool),
];
const RUN_BOOLS: &[&str] = &["is_pinned"];

fn is_int(v: &Value) -> bool {
    v.as_f64().is_some_and(|f| v.is_number() && f.is_finite() && f.fract() == 0.0)
}

fn shape(row: &Value, fields: &[(&str, Kind)]) -> Result<Obj, MethodError> {
    let Value::Object(o) = row else { return Err(returns_invalid()) };
    let mut out = Map::new();
    for (key, kind) in fields {
        let v = o.get(*key).cloned().unwrap_or(Value::Null);
        let ok = match kind {
            Kind::Str => v.is_string(),
            Kind::Int => is_int(&v),
            Kind::NullInt => v.is_null() || is_int(&v),
            Kind::NullStr => v.is_null() || v.is_string(),
            Kind::Bool => v.is_boolean(),
            Kind::Status => v.as_str().is_some_and(|s| RUN_STATUSES.contains(&s)),
        };
        // A missing nullable key is `undefined`, which `.nullable()` refuses.
        if !ok || !o.contains_key(*key) {
            return Err(returns_invalid());
        }
        out.insert((*key).to_owned(), v);
    }
    Ok(out)
}

fn script_with_vars(row: &Value, vars: &[Value]) -> R {
    let mut out = shape(row, SCRIPT_SHAPE)?;
    let vars = vars.iter().map(|v| shape(v, VAR_SHAPE).map(Value::Object)).collect::<Result<Vec<_>, _>>()?;
    out.insert("vars".into(), Value::Array(vars));
    Ok(Value::Object(out))
}

fn var_rows(rows: &[Value]) -> R {
    Ok(Value::Array(rows.iter().map(|v| shape(v, VAR_SHAPE).map(Value::Object)).collect::<Result<Vec<_>, _>>()?))
}

// ---------------------------------------------------------------------------
// Host operations, with the params `host-ctx.ts` sent.

/// `ctx.projectDb({ resourceId, filename: "bash.db" })` and the entity
/// repository (`ctx.entity`) over it.
struct Db<'a> {
    ctx: &'a Ctx,
    resource_id: String,
}

/// `serializeWriteValue`: booleans are stored as 0/1.
fn write_value(v: &Value) -> Value {
    match v {
        Value::Bool(b) => json!(if *b { 1 } else { 0 }),
        other => other.clone(),
    }
}

/// `coerceRowBooleans`.
fn coerce(mut row: Value, bools: &[&str]) -> Value {
    if let Value::Object(o) = &mut row {
        for key in bools {
            if let Some(v) = o.get_mut(*key) {
                if !v.is_null() && !v.is_boolean() {
                    let truth = v.as_f64() == Some(1.0) && v.is_number() || v.as_str() == Some("1") || v.as_str() == Some("true");
                    *v = Value::Bool(truth);
                }
            }
        }
    }
    row
}

impl<'a> Db<'a> {
    fn new(ctx: &'a Ctx, resource_id: &str) -> Self {
        Self { ctx, resource_id: resource_id.to_owned() }
    }

    fn query(&self, sql: &str, params: Vec<Value>) -> Result<Vec<Value>, MethodError> {
        let rows = self.ctx.op(
            "dbQuery",
            json!({ "appletId": APPLET_ID, "resourceId": self.resource_id, "filename": DB_FILENAME, "sql": sql, "params": params }),
        )?;
        Ok(match rows {
            Value::Array(rows) => rows,
            _ => Vec::new(),
        })
    }

    fn execute(&self, sql: &str, params: Vec<Value>) -> R {
        Ok(self.ctx.op(
            "dbExecute",
            json!({ "appletId": APPLET_ID, "resourceId": self.resource_id, "filename": DB_FILENAME, "sql": sql, "params": params }),
        )?)
    }

    fn find(&self, table: &str, bools: &[&str], wheres: &[(&str, Value)], order_by: &[(&str, &str)], limit: Option<i64>) -> Result<Vec<Value>, MethodError> {
        let mut parts = vec![format!("SELECT * FROM {table}")];
        if !wheres.is_empty() {
            parts.push(format!("WHERE {}", wheres.iter().map(|(k, _)| format!("{k} = ?")).collect::<Vec<_>>().join(" AND ")));
        }
        if !order_by.is_empty() {
            parts.push(format!("ORDER BY {}", order_by.iter().map(|(k, d)| format!("{k} {}", d.to_uppercase())).collect::<Vec<_>>().join(", ")));
        }
        if let Some(limit) = limit.filter(|l| *l != 0) {
            parts.push(format!("LIMIT {limit}"));
        }
        let rows = self.query(&parts.join(" "), wheres.iter().map(|(_, v)| write_value(v)).collect())?;
        Ok(rows.into_iter().map(|r| coerce(r, bools)).collect())
    }

    fn find_by_id(&self, table: &str, bools: &[&str], id: &str) -> Result<Option<Value>, MethodError> {
        let rows = self.query(&format!("SELECT * FROM {table} WHERE id = ? LIMIT 1"), vec![json!(id)])?;
        Ok(rows.into_iter().next().map(|r| coerce(r, bools)))
    }

    fn count(&self, table: &str) -> Result<f64, MethodError> {
        let rows = self.query(&format!("SELECT COUNT(*) AS n FROM {table}"), vec![])?;
        // `Number(rows[0]?.n ?? 0)`.
        Ok(match rows.first().map(|r| r["n"].clone()) {
            None | Some(Value::Null) => 0.0,
            Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
            Some(Value::String(s)) => js::trim(&s).parse::<f64>().unwrap_or(if js::trim(&s).is_empty() { 0.0 } else { f64::NAN }),
            Some(Value::Bool(b)) => f64::from(u8::from(b)),
            Some(_) => f64::NAN,
        })
    }

    fn insert(&self, table: &str, row: &Obj) -> Result<(), MethodError> {
        let cols: Vec<&str> = row.keys().map(String::as_str).collect();
        let sql = format!("INSERT INTO {table} ({}) VALUES ({})", cols.join(", "), cols.iter().map(|_| "?").collect::<Vec<_>>().join(", "));
        self.execute(&sql, row.values().map(write_value).collect())?;
        Ok(())
    }

    fn update(&self, table: &str, bools: &[&str], id: &str, patch: &Obj) -> R {
        let sets = patch.keys().map(|k| format!("{k} = ?")).collect::<Vec<_>>().join(", ");
        let mut values: Vec<Value> = patch.values().map(write_value).collect();
        values.push(json!(id));
        self.execute(&format!("UPDATE {table} SET {sets} WHERE id = ?"), values)?;
        let rows = self.query(&format!("SELECT * FROM {table} WHERE id = ? LIMIT 1"), vec![json!(id)])?;
        Ok(match rows.into_iter().next() {
            Some(row) => coerce(row, bools),
            None => {
                let mut out = Map::new();
                out.insert("id".into(), json!(id));
                out.extend(patch.clone());
                Value::Object(out)
            }
        })
    }

    fn delete(&self, table: &str, id: &str) -> Result<(), MethodError> {
        self.execute(&format!("DELETE FROM {table} WHERE id = ?"), vec![json!(id)])?;
        Ok(())
    }

    fn vars(&self, script_id: &str) -> Result<Vec<Value>, MethodError> {
        self.find("script_vars", &[], &[("script_id", json!(script_id))], &[("sort_order", "asc")], None)
    }
}

fn emit(ctx: &Ctx, name: &str, payload: Value) -> Result<(), MethodError> {
    ctx.op("eventEmit", json!({ "name": name, "payload": payload, "appletId": APPLET_ID, "manifestId": APPLET_ID }))?;
    Ok(())
}

/// `ctx.log.<level>(message, data, resourceId)`: fire-and-forget.
fn log(ctx: &Ctx, level: &str, message: &str, data: Value, resource_id: &str) {
    let _ = ctx.op(
        "log",
        json!({ "appletId": APPLET_ID, "level": level, "message": message, "data": data, "resourceId": resource_id, "ts": now() }),
    );
}

fn core_invoke(ctx: &Ctx, cmd: &str, args: Value) -> R {
    Ok(ctx.op("core.invoke", json!({ "cmd": cmd, "args": args }))?)
}

/// `logActivity` (`ctx-helpers.ts`): never fails the mutation.
fn log_activity(ctx: &Ctx, resource_id: &str, title: &str, severity: &str) {
    if let Err(error) = emit(ctx, "activity.log", json!({ "title": title, "severity": severity, "resourceId": resource_id })) {
        log(ctx, "warn", "bash-run: activity log failed", json!({ "title": title, "err": error_text(&error) }), resource_id);
    }
}

/// The `ensureSchema` wrapper `index.node.ts` put around every handler: a
/// string `resourceId` in the params gets the schema first (before the Zod
/// parse). The Node `schemaReady` map kept concurrent first calls on one
/// `dbMigrate`; Core's lock does that here (L1), and the ledger makes the
/// repeat a no-op.
fn ensure_schema(ctx: &Ctx, params: &Value) -> Result<(), MethodError> {
    let Some(resource_id) = params.get("resourceId").and_then(Value::as_str).filter(|r| !r.is_empty()) else { return Ok(()) };
    migrate(ctx, resource_id)
}

fn migrate(ctx: &Ctx, resource_id: &str) -> Result<(), MethodError> {
    let granted = ctx.op("lock.acquire", json!({ "key": format!("schema:{resource_id}") }))?;
    let outcome = ctx.op(
        "dbMigrate",
        json!({
            "appletId": APPLET_ID,
            "resourceId": resource_id,
            "filename": DB_FILENAME,
            "migrations": [{ "id": MIGRATION_ID, "sql": MIGRATION_SQL }],
        }),
    );
    let _ = ctx.op("lock.release", json!({ "lockRef": granted.get("lockRef").cloned().unwrap_or(Value::Null) }));
    outcome?;
    Ok(())
}

fn with_schema(ctx: &Ctx, params: Value, body: impl FnOnce(&Ctx, Obj) -> R) -> R {
    ensure_schema(ctx, &params)?;
    body(ctx, object(&params)?)
}

// ---------------------------------------------------------------------------
// P1 processes (the Node `RUNNING` map).

/// `process.status {key}`: `None` for an unknown key (`not_found:`).
fn process_status(ctx: &Ctx, key: &str) -> Result<Option<Value>, MethodError> {
    match ctx.op("process.status", json!({ "key": key })) {
        Ok(status) => Ok(Some(status)),
        Err(OpError { message, .. }) if message.starts_with("not_found:") => Ok(None),
        Err(error) => Err(error.into()),
    }
}

fn live(status: &Value) -> bool {
    status["state"].as_str().is_some_and(|state| state != "exited")
}

/// `isRunActive(runId)`.
fn is_run_active(ctx: &Ctx, run_id: &str) -> Result<bool, MethodError> {
    Ok(process_status(ctx, run_id)?.is_some_and(|status| live(&status)))
}

/// `activeRunIds()`: the keys of this Resource's live script processes.
fn active_run_ids(ctx: &Ctx) -> Result<Vec<String>, MethodError> {
    let listed = ctx.op("process.list", json!({}))?;
    Ok(listed["processes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|p| p["id"] == PROCESS_ID && live(p))
        .filter_map(|p| p["key"].as_str().map(str::to_owned))
        .collect())
}

// ---------------------------------------------------------------------------
// Templates (`lib/template.ts`).

/// One `{{ name }}` match: byte range and name.
fn placeholders(body: &str) -> Vec<(usize, usize, &str)> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < body.len() {
        if body[i..].starts_with("{{") {
            let mut j = i + 2;
            let skip = |j: &mut usize| {
                while let Some(c) = body[*j..].chars().next().filter(|c| js::is_js_space(*c)) {
                    *j += c.len_utf8();
                }
            };
            skip(&mut j);
            let start = j;
            if body[j..].chars().next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_') {
                j += 1;
                while body[j..].chars().next().is_some_and(|c| c.is_ascii_alphanumeric() || c == '_') {
                    j += 1;
                }
                let name = &body[start..j];
                skip(&mut j);
                if body[j..].starts_with("}}") {
                    out.push((i, j + 2, name));
                    i = j + 2;
                    continue;
                }
            }
        }
        i += body[i..].chars().next().map_or(1, char::len_utf8);
    }
    out
}

/// `parseVariables`: distinct names in first-appearance order.
fn parse_variables(body: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for (_, _, name) in placeholders(body) {
        if !out.iter().any(|n| n == name) {
            out.push(name.to_owned());
        }
    }
    out
}

fn substitute(body: &str, values: &Obj) -> String {
    let mut out = String::new();
    let mut last = 0;
    for (start, end, name) in placeholders(body) {
        out.push_str(&body[last..start]);
        match values.get(name).and_then(Value::as_str) {
            Some(value) => out.push_str(value),
            None => out.push_str(&body[start..end]),
        }
        last = end;
    }
    out.push_str(&body[last..]);
    out
}

fn unbound_variables(body: &str, values: &Obj) -> Vec<String> {
    parse_variables(body).into_iter().filter(|n| !values.contains_key(n)).collect()
}

/// `effectiveValues`: `saved_value ?? default_value` per variable row.
fn effective_values(vars: &[Value]) -> Obj {
    let mut out = Map::new();
    for v in vars {
        let value = match &v["saved_value"] {
            Value::Null => v.get("default_value").cloned().unwrap_or(Value::Null),
            saved => saved.clone(),
        };
        out.insert(v["name"].as_str().unwrap_or("undefined").to_owned(), value);
    }
    js::js_order(out)
}

// ---------------------------------------------------------------------------
// Logs (`lib/log.ts`).

/// `truncateSegments`: keep `MAX_LOG_CHARS` UTF-16 units of the head and
/// append the notice. `forced` is Core's truncation flag: output past the
/// retained head existed, so the Node total was over the limit.
fn truncate_segments(segments: Vec<(u8, String)>, forced: bool) -> Vec<(u8, String)> {
    let total: usize = segments.iter().map(|(_, t)| js::utf16_len(t)).sum();
    if total <= MAX_LOG_CHARS && !forced {
        return segments;
    }
    let mut out = Vec::new();
    let mut budget = MAX_LOG_CHARS;
    for (tag, text) in segments {
        if budget == 0 {
            break;
        }
        let len = js::utf16_len(&text);
        if len <= budget {
            out.push((tag, text));
            budget -= len;
        } else {
            out.push((tag, js::utf16_head(&text, budget).to_owned()));
            budget = 0;
        }
    }
    out.push((1, TRUNCATION_NOTICE.to_owned()));
    out
}

fn segments_json(segments: &[(u8, String)]) -> String {
    Value::Array(segments.iter().map(|(tag, text)| json!([tag, text])).collect()).to_string()
}

/// `parseSegments`: `[stream, text]` pairs with a string text.
fn parse_segments(text: &Value) -> Vec<Value> {
    let parsed: Value = text.as_str().and_then(|s| serde_json::from_str(s).ok()).unwrap_or(Value::Null);
    match parsed {
        Value::Array(items) => items
            .into_iter()
            .filter(|s| s.as_array().is_some_and(|pair| pair.len() == 2 && pair[1].is_string()))
            .collect(),
        _ => Vec::new(),
    }
}

/// `pruneRuns`.
fn prune_runs(db: &Db, script_id: &str) -> Result<(), MethodError> {
    db.execute(
        "DELETE FROM runs\n      WHERE script_id = ?\n        AND is_pinned = 0\n        AND id NOT IN (\n          SELECT id FROM runs\n           WHERE script_id = ? AND is_pinned = 0\n           ORDER BY started_at DESC\n           LIMIT ?\n        )",
        vec![json!(script_id), json!(script_id), json!(RUN_HISTORY_LIMIT)],
    )?;
    Ok(())
}

/// `settle()` of `runner.ts`: write the terminal row, prune, then announce
/// the terminal status. Neither failure fails the call.
fn settle(ctx: &Ctx, (resource_id, run_id, script_id): (&str, &str, &str), status: &str, exit_code: Value, segments: Vec<(u8, String)>, forced: bool) {
    let finished_at = now();
    let segments = truncate_segments(segments, forced);
    let db = Db::new(ctx, resource_id);
    let written = db
        .execute(
            "UPDATE runs SET status = ?, exit_code = ?, finished_at = ?, log_json = ? WHERE id = ?",
            vec![json!(status), exit_code.clone(), json!(finished_at), json!(segments_json(&segments)), json!(run_id)],
        )
        .and_then(|_| prune_runs(&db, script_id));
    if let Err(error) = written {
        log(ctx, "error", "bash-run: failed to finalize run row", json!({ "runId": run_id, "err": error_text(&error) }), resource_id);
    }
    let payload = json!({ "resourceId": resource_id, "runId": run_id, "scriptId": script_id, "status": status, "exitCode": exit_code });
    if let Err(error) = emit(ctx, "bashRun.status", payload) {
        log(ctx, "warn", "bash-run: failed to emit terminal status", json!({ "runId": run_id, "err": error_text(&error) }), resource_id);
    }
}

// ---------------------------------------------------------------------------
// Search push (`searchPush.ts`).

fn push_scripts_to_search(ctx: &Ctx, resource_id: &str) {
    if resource_id.is_empty() {
        return;
    }
    let pushed = (|| -> Result<(), MethodError> {
        let db = Db::new(ctx, resource_id);
        let scripts = db.query("SELECT id, name, description, folder, body, updated_at FROM scripts ORDER BY sort_order ASC", vec![])?;
        let vars = db.query("SELECT script_id, name FROM script_vars ORDER BY sort_order ASC", vec![])?;
        let truthy = |v: &Value| match v {
            Value::Null => false,
            Value::Bool(b) => *b,
            Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
            Value::String(s) => !s.is_empty(),
            _ => true,
        };
        let text = |v: &Value| match v {
            Value::String(s) => s.clone(),
            Value::Null => String::new(),
            other => other.to_string(),
        };
        let mut docs = Vec::new();
        for s in &scripts {
            let mut keywords = vec![js::trim(&text(&s["folder"])).to_owned()];
            for v in vars.iter().filter(|v| v["script_id"] == s["id"]) {
                keywords.push(js::trim(&text(&v["name"])).to_owned());
            }
            keywords.retain(|k| !k.is_empty());
            let mut doc = Map::new();
            doc.insert("id".into(), s["id"].clone());
            doc.insert("type".into(), json!("script"));
            doc.insert("title".into(), if truthy(&s["name"]) { s["name"].clone() } else { json!("(untitled script)") });
            if truthy(&s["description"]) {
                doc.insert("subtitle".into(), s["description"].clone());
            }
            if truthy(&s["body"]) {
                doc.insert("body".into(), json!(js::utf16_head(&text(&s["body"]), MAX_BODY)));
            }
            if !keywords.is_empty() {
                doc.insert("keywords".into(), json!(keywords));
            }
            doc.insert("route".into(), json!(format!("/tab/resource/{resource_id}")));
            doc.insert("resourceId".into(), json!(resource_id));
            doc.insert("icon".into(), json!("SquareChevronRight"));
            if s["updated_at"].is_number() {
                doc.insert("updatedAt".into(), s["updated_at"].clone());
            }
            docs.push(Value::Object(doc));
        }
        ctx.op(
            "search.index",
            json!({ "docs": docs, "replace": { "resourceId": resource_id, "types": ["script"] }, "appletId": APPLET_ID, "manifestId": APPLET_ID }),
        )?;
        Ok(())
    })();
    if let Err(error) = pushed {
        log(ctx, "error", "bash-run: search push failed", json!({ "err": error_text(&error) }), resource_id);
    }
}

// ---------------------------------------------------------------------------
// Methods.

fn health(ctx: &Ctx, params: Value) -> R {
    with_schema(ctx, params, |ctx, _| {
        let applet = if ctx.applet_id.is_empty() { APPLET_ID.to_owned() } else { ctx.applet_id.clone() };
        // `activeRuns`: the live runs Core holds for this Resource (Node
        // counted every run of the sidecar process).
        let active = active_run_ids(ctx)?.len();
        Ok(json!({ "ok": true, "appletId": applet, "pid": 0, "nodeVersion": "unknown", "serverTs": now(), "activeRuns": active }))
    })
}

fn get_resource_context(ctx: &Ctx, params: Value) -> R {
    with_schema(ctx, params, |ctx, p| {
        let resource_id = req_str(&p, "resourceId")?;
        opt_str(&p, "projectId")?;
        opt_str(&p, "folderPath")?;
        let db = Db::new(ctx, &resource_id);
        let mut lines: Vec<String> = vec!["# Bash Run".into(), String::new()];
        let done = |lines: Vec<String>| Ok(json!({ "markdown": format!("{}\n", lines.join("\n")) }));
        let scripts = match db.find("scripts", &[], &[], &[("sort_order", "asc")], None) {
            Ok(scripts) => scripts,
            Err(error) => {
                lines.push(format!("_Could not read scripts: {}_", error.message));
                return done(lines);
            }
        };
        if scripts.is_empty() {
            lines.push("_No scripts yet._".into());
            lines.push(String::new());
            lines.push("Create one with `@rightplace/bash-run.createScript` — `body` may reference `{{variables}}`, and `folder` is optional (empty runs in the project folder).".into());
            return done(lines);
        }
        lines.push(format!("{} script{}.", scripts.len(), if scripts.len() == 1 { "" } else { "s" }));
        lines.push(String::new());
        let text = |v: &Value| match v {
            Value::String(s) => s.clone(),
            Value::Null => "null".into(),
            other => other.to_string(),
        };
        let truthy = |v: &Value| !matches!(v, Value::Null) && v != "" && v != &json!(false) && v != &json!(0);
        for s in &scripts {
            lines.push(format!("## {}", text(&s["name"])));
            lines.push(format!("- **id:** `{}`", text(&s["id"])));
            if truthy(&s["description"]) {
                lines.push(format!("- **description:** {}", text(&s["description"])));
            }
            let runs_in = if truthy(&s["folder"]) { format!("`{}`", text(&s["folder"])) } else { "the project folder".into() };
            lines.push(format!("- **runs in:** {runs_in}"));
            let vars = db.vars(s["id"].as_str().unwrap_or_default())?;
            if !vars.is_empty() {
                let rendered = vars
                    .iter()
                    .map(|v| {
                        let current = if v["saved_value"].is_null() { v.get("default_value").cloned().unwrap_or(Value::Null) } else { v["saved_value"].clone() };
                        let note = if v.get("saved_value") != Some(&Value::Null) { " (overridden)" } else { "" };
                        format!("`{}` = {}{note}", text(&v["name"]), current)
                    })
                    .collect::<Vec<_>>()
                    .join(", ");
                lines.push(format!("- **variables:** {rendered}"));
            }
            let last = db.find("runs", RUN_BOOLS, &[("script_id", s["id"].clone())], &[("started_at", "desc")], Some(1))?;
            match last.first() {
                Some(last) => {
                    let started = if last["started_at"].is_null() { 0.0 } else { last["started_at"].as_f64().unwrap_or(f64::NAN) };
                    let when = js::iso_string(started).ok_or_else(|| MethodError::new("Invalid time value"))?;
                    let code = if last["exit_code"].is_null() { String::new() } else { format!(" (exit {})", js::number_text(&last["exit_code"])) };
                    lines.push(format!("- **last run:** {}{code} at {when}", text(&last["status"])));
                }
                None => lines.push("- **last run:** never".into()),
            }
            lines.push(String::new());
        }
        lines.push("Run one with `@rightplace/bash-run.startRun` — it returns a `runId` immediately; read the output back with `@rightplace/bash-run.getRun`.".into());
        done(lines)
    })
}

/// A resource-scoped method in the portable manifest (the Node registration
/// was global). Core selects the Resource from `resourceId`, so the schema,
/// the sweep and the search push run under that Resource.
fn init_resource(ctx: &Ctx, params: Value) -> R {
    with_schema(ctx, params, |ctx, p| {
        let resource_id = req_str(&p, "resourceId")?;
        opt_str(&p, "folderPath")?;
        migrate(ctx, &resource_id)?;
        // `sweepInterruptedRuns`; a failure (a table not yet visible) is 0.
        let swept = sweep_interrupted_runs(ctx, &resource_id).unwrap_or_else(|_| json!(0));
        push_scripts_to_search(ctx, &resource_id);
        Ok(json!({ "initialized": true, "swept": swept }))
    })
}

/// Rows left `running` with no live process behind them become
/// `interrupted` (the live runs Core holds for this Resource are skipped).
fn sweep_interrupted_runs(ctx: &Ctx, resource_id: &str) -> R {
    let db = Db::new(ctx, resource_id);
    let live = active_run_ids(ctx)?;
    let mut sql = "UPDATE runs SET status = 'interrupted', finished_at = ? WHERE status = 'running'".to_owned();
    if !live.is_empty() {
        sql.push_str(&format!(" AND id NOT IN ({})", live.iter().map(|_| "?").collect::<Vec<_>>().join(", ")));
    }
    let mut params = vec![json!(now())];
    params.extend(live.into_iter().map(Value::String));
    let res = db.execute(&sql, params)?;
    // `z.number().int()` of the returns.
    let swept = res.get("rowsAffected").cloned().unwrap_or(Value::Null);
    if !is_int(&swept) {
        return Err(returns_invalid());
    }
    Ok(swept)
}

fn list_scripts(ctx: &Ctx, params: Value) -> R {
    with_schema(ctx, params, |ctx, p| {
        let resource_id = req_str(&p, "resourceId")?;
        let db = Db::new(ctx, &resource_id);
        let scripts = db.find("scripts", &[], &[], &[("sort_order", "asc")], None)?;
        let mut out = Vec::new();
        for s in &scripts {
            let vars = db.vars(s["id"].as_str().unwrap_or_default())?;
            out.push((s.clone(), vars));
        }
        Ok(Value::Array(out.iter().map(|(s, v)| script_with_vars(s, v)).collect::<Result<_, _>>()?))
    })
}

fn get_script(ctx: &Ctx, params: Value) -> R {
    with_schema(ctx, params, |ctx, p| {
        let resource_id = req_str(&p, "resourceId")?;
        let script_id = req_str(&p, "scriptId")?;
        let db = Db::new(ctx, &resource_id);
        let Some(row) = db.find_by_id("scripts", &[], &script_id)? else { return Ok(Value::Null) };
        let vars = db.vars(&script_id)?;
        script_with_vars(&row, &vars)
    })
}

/// `reconcileVars`: delete dropped names, update survivors (keeping their
/// `saved_value` and id), insert new ones.
fn reconcile_vars(db: &Db, script_id: &str, next: &[(String, String)]) -> Result<Vec<Value>, MethodError> {
    let existing = db.vars(script_id)?;
    for row in &existing {
        if !next.iter().any(|(name, _)| row["name"] == name.as_str()) {
            db.delete("script_vars", row["id"].as_str().unwrap_or_default())?;
        }
    }
    let mut out = Vec::new();
    for (i, (name, default_value)) in next.iter().enumerate() {
        // `new Map(existing.map(...))`: the last row of a name wins.
        match existing.iter().rev().find(|row| row["name"] == name.as_str()) {
            Some(prev) => {
                let mut patch = Map::new();
                patch.insert("default_value".into(), json!(default_value));
                patch.insert("sort_order".into(), json!(i));
                out.push(db.update("script_vars", &[], prev["id"].as_str().unwrap_or_default(), &patch)?);
            }
            None => {
                let mut row = Map::new();
                row.insert("id".into(), json!(new_uuid()));
                row.insert("script_id".into(), json!(script_id));
                row.insert("name".into(), json!(name));
                row.insert("default_value".into(), json!(default_value));
                row.insert("saved_value".into(), Value::Null);
                row.insert("sort_order".into(), json!(i));
                db.insert("script_vars", &row)?;
                out.push(Value::Object(row));
            }
        }
    }
    Ok(out)
}

fn create_script(ctx: &Ctx, params: Value) -> R {
    with_schema(ctx, params, |ctx, p| {
        let resource_id = req_str(&p, "resourceId")?;
        let name = req_str(&p, "name")?;
        if js::utf16_len(&name) < 1 {
            return Err(params_invalid());
        }
        let description = opt_str(&p, "description")?.unwrap_or_default();
        let folder = opt_str(&p, "folder")?.unwrap_or_default();
        let body = opt_str(&p, "body")?.unwrap_or_default();
        let vars = match p.get("vars") {
            None => Vec::new(),
            Some(v) => var_inputs(v)?,
        };
        let db = Db::new(ctx, &resource_id);
        let now = now();
        let count = db.count("scripts")?;
        let mut row = Map::new();
        row.insert("id".into(), json!(new_uuid()));
        row.insert("name".into(), json!(name));
        row.insert("description".into(), json!(description));
        row.insert("folder".into(), json!(folder));
        row.insert("body".into(), json!(body));
        row.insert("sort_order".into(), num(count));
        row.insert("created_at".into(), json!(now));
        row.insert("updated_at".into(), json!(now));
        db.insert("scripts", &row)?;
        let id = row["id"].as_str().unwrap_or_default().to_owned();
        let vars = reconcile_vars(&db, &id, &vars)?;
        log_activity(ctx, &resource_id, &format!("Created bash script \"{name}\""), "info");
        push_scripts_to_search(ctx, &resource_id);
        script_with_vars(&Value::Object(row), &vars)
    })
}

fn update_script(ctx: &Ctx, params: Value) -> R {
    with_schema(ctx, params, |ctx, p| {
        let resource_id = req_str(&p, "resourceId")?;
        let script_id = req_str(&p, "scriptId")?;
        let name = opt_str(&p, "name")?;
        if name.as_deref().is_some_and(|n| js::utf16_len(n) < 1) {
            return Err(params_invalid());
        }
        let description = opt_str(&p, "description")?;
        let folder = opt_str(&p, "folder")?;
        let body = opt_str(&p, "body")?;
        let vars = match p.get("vars") {
            None => None,
            Some(v) => Some(var_inputs(v)?),
        };
        let db = Db::new(ctx, &resource_id);
        if db.find_by_id("scripts", &[], &script_id)?.is_none() {
            return Err(fail("SCRIPT_NOT_FOUND"));
        }
        let mut patch = Map::new();
        patch.insert("updated_at".into(), json!(now()));
        for (key, value) in [("name", name), ("description", description), ("folder", folder), ("body", body)] {
            if let Some(value) = value {
                patch.insert(key.into(), json!(value));
            }
        }
        let row = db.update("scripts", &[], &script_id, &patch)?;
        let vars = match vars {
            Some(next) => reconcile_vars(&db, &script_id, &next)?,
            None => db.vars(&script_id)?,
        };
        let title = match &row["name"] {
            Value::String(s) => s.clone(),
            Value::Null => "undefined".into(),
            other => other.to_string(),
        };
        log_activity(ctx, &resource_id, &format!("Updated bash script \"{title}\""), "info");
        push_scripts_to_search(ctx, &resource_id);
        script_with_vars(&row, &vars)
    })
}

fn delete_script(ctx: &Ctx, params: Value) -> R {
    with_schema(ctx, params, |ctx, p| {
        let resource_id = req_str(&p, "resourceId")?;
        let script_id = req_str(&p, "scriptId")?;
        let db = Db::new(ctx, &resource_id);
        let Some(existing) = db.find_by_id("scripts", &[], &script_id)? else { return Err(fail("SCRIPT_NOT_FOUND")) };
        db.delete("scripts", &script_id)?;
        let name = existing["name"].as_str().map(str::to_owned).unwrap_or_else(|| existing["name"].to_string());
        log_activity(ctx, &resource_id, &format!("Deleted bash script \"{name}\""), "warning");
        push_scripts_to_search(ctx, &resource_id);
        Ok(json!({ "ok": true }))
    })
}

fn set_script_values(ctx: &Ctx, params: Value) -> R {
    with_schema(ctx, params, |ctx, p| {
        let resource_id = req_str(&p, "resourceId")?;
        let script_id = req_str(&p, "scriptId")?;
        let values = str_record(p.get("values").unwrap_or(&Value::Null))?;
        let db = Db::new(ctx, &resource_id);
        let rows = db.vars(&script_id)?;
        let mut out = Vec::new();
        for row in rows {
            match row["name"].as_str().and_then(|name| values.get(name)) {
                Some(value) => {
                    let mut patch = Map::new();
                    patch.insert("saved_value".into(), value.clone());
                    out.push(db.update("script_vars", &[], row["id"].as_str().unwrap_or_default(), &patch)?);
                }
                None => out.push(row),
            }
        }
        var_rows(&out)
    })
}

fn reset_script_values(ctx: &Ctx, params: Value) -> R {
    with_schema(ctx, params, |ctx, p| {
        let resource_id = req_str(&p, "resourceId")?;
        let script_id = req_str(&p, "scriptId")?;
        let names: Option<Vec<String>> = match p.get("names") {
            None => None,
            Some(Value::Array(a)) if a.iter().all(Value::is_string) => Some(a.iter().filter_map(Value::as_str).map(str::to_owned).collect()),
            Some(_) => return Err(params_invalid()),
        };
        let db = Db::new(ctx, &resource_id);
        let rows = db.vars(&script_id)?;
        let mut out = Vec::new();
        for row in rows {
            if let Some(names) = &names {
                if !row["name"].as_str().is_some_and(|name| names.iter().any(|n| n == name)) {
                    out.push(row);
                    continue;
                }
            }
            let mut patch = Map::new();
            patch.insert("saved_value".into(), Value::Null);
            out.push(db.update("script_vars", &[], row["id"].as_str().unwrap_or_default(), &patch)?);
        }
        var_rows(&out)
    })
}

/// `projectFolderFor`: the project folder behind the Resource, or "".
fn project_folder_for(ctx: &Ctx, resource_id: &str) -> Result<String, MethodError> {
    let resource = core_invoke(ctx, "cmd_get_resource", json!({ "id": resource_id }))?;
    let pick = |row: &Value, a: &str, b: &str| -> Value {
        match row.get(a) {
            Some(v) if !v.is_null() => v.clone(),
            _ => row.get(b).cloned().unwrap_or(Value::Null),
        }
    };
    let project_id = pick(&resource, "projectId", "project_id");
    let truthy = !matches!(&project_id, Value::Null | Value::Bool(false)) && project_id != "" && project_id != json!(0);
    if !truthy {
        return Ok(String::new());
    }
    let project = core_invoke(ctx, "cmd_get_project", json!({ "id": project_id }))?;
    Ok(match pick(&project, "folderPath", "folder_path") {
        Value::String(s) => s,
        Value::Null => String::new(),
        other => other.to_string(),
    })
}

/// `path.isAbsolute` without node:path (`runs.ts` `isAbsoluteish`).
fn is_absoluteish(p: &str) -> bool {
    let t = js::trim(p);
    let b = t.as_bytes();
    t.starts_with('/') || (b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/')) || t.starts_with("\\\\")
}

/// `resolveCwd` (`lib/resolve-cwd.ts`).
fn resolve_cwd(project_folder: &str, folder: &str) -> String {
    let raw = js::trim(folder);
    if raw.is_empty() {
        return project_folder.to_owned();
    }
    if js::is_absolute(raw) {
        return js::normalize(raw);
    }
    js::normalize(&js::join(&[project_folder, raw]))
}

/// `assertUsableCwd` through `cmd_fs_stat` (an existence probe with the
/// parent as the base): any stat failure is "does not exist", as
/// `existsSync` reported.
fn usable_cwd(ctx: &Ctx, cwd: &str) -> Result<(), MethodError> {
    let stat = core_invoke(ctx, "cmd_fs_stat", json!({ "path": cwd, "basePath": js::dirname(cwd) }));
    match stat {
        Err(_) => Err(fail("CWD_NOT_FOUND")),
        Ok(stat) if stat["isDir"] != Value::Bool(true) => Err(fail("CWD_NOT_FOUND")),
        Ok(_) => Ok(()),
    }
}

fn start_run(ctx: &Ctx, params: Value) -> R {
    with_schema(ctx, params, |ctx, p| {
        let resource_id = req_str(&p, "resourceId")?;
        let script_id = req_str(&p, "scriptId")?;
        let call_values = match p.get("values") {
            None => None,
            Some(v) => Some(str_record(v)?),
        };
        let db = Db::new(ctx, &resource_id);
        let Some(script) = db.find_by_id("scripts", &[], &script_id)? else { return Err(fail("SCRIPT_NOT_FOUND")) };
        let vars = db.vars(&script_id)?;
        // Precedence: explicit call values > saved override > default.
        let mut values = effective_values(&vars);
        for (k, v) in call_values.unwrap_or_default() {
            values.insert(k, v);
        }
        let values = js::js_order(values);
        let folder = script["folder"].as_str().unwrap_or_default().to_owned();
        let body = script["body"].as_str().unwrap_or_default().to_owned();
        let needs_project_folder = js::trim(&folder).is_empty() || !is_absoluteish(&folder);
        let project_folder = if needs_project_folder { project_folder_for(ctx, &resource_id)? } else { String::new() };
        let cwd = resolve_cwd(&project_folder, &folder);
        usable_cwd(ctx, &cwd)?;

        let run_id = new_uuid();
        let started_at = now();
        let mut row = Map::new();
        row.insert("id".into(), json!(run_id));
        row.insert("script_id".into(), json!(script_id));
        row.insert("status".into(), json!("running"));
        row.insert("exit_code".into(), Value::Null);
        row.insert("cwd".into(), json!(cwd));
        row.insert("values_json".into(), json!(Value::Object(values.clone()).to_string()));
        row.insert("log_json".into(), json!("[]"));
        row.insert("started_at".into(), json!(started_at));
        row.insert("finished_at".into(), Value::Null);
        row.insert("is_pinned".into(), json!(false));
        db.insert("runs", &row)?;

        let unbound = unbound_variables(&body, &values);
        // Announce `running` before spawning.
        emit(ctx, "bashRun.status", json!({ "resourceId": resource_id, "runId": run_id, "scriptId": script_id, "status": "running", "exitCode": null }))?;

        // `toEnv`: every value also as `RP_VAR_<name>`. A name P1 cannot
        // pass as an environment variable is left out.
        let env: Obj = values
            .iter()
            .filter_map(|(k, v)| {
                let name = format!("RP_VAR_{k}");
                let ok = name.len() <= 128 && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_');
                ok.then(|| (name, v.clone()))
            })
            .collect();
        let started = ctx.op(
            "process.start",
            json!({
                "id": PROCESS_ID,
                "key": run_id,
                "args": ["-lc", substitute(&body, &values)],
                "cwd": cwd,
                "env": env,
                "output": {
                    "event": "bashRun.output",
                    "mode": "chunks",
                    "flushMs": 60,
                    "flushBytes": 8192,
                    "retainBytes": RETAIN_BYTES,
                    "payload": { "resourceId": resource_id, "runId": run_id, "scriptId": script_id },
                },
                "onExit": SETTLE_METHOD,
                "exitParams": { "runId": run_id, "scriptId": script_id },
                "killGraceMs": 3000,
            }),
        );
        let name = script["name"].as_str().map(str::to_owned).unwrap_or_else(|| script["name"].to_string());
        log_activity(ctx, &resource_id, &format!("Ran bash script \"{name}\""), "info");
        if let Err(error) = started {
            // The child's `error` event, which Node delivered after the
            // activity emit had gone out: the message on stderr, then settle
            // as failed (the flushed batch first, as `settle` flushed).
            let text = format!("\n{}\n", error.message);
            let chunk = json!({ "resourceId": resource_id, "runId": run_id, "scriptId": script_id, "stream": "stderr", "chunk": text });
            if let Err(error) = emit(ctx, "bashRun.output", chunk) {
                log(ctx, "warn", "bash-run: failed to emit output batch", json!({ "runId": run_id, "err": error_text(&error) }), &resource_id);
            }
            settle(ctx, (&resource_id, &run_id, &script_id), "failed", Value::Null, vec![(1, text)], false);
        }
        Ok(json!({ "runId": run_id, "cwd": cwd, "unbound": unbound }))
    })
}

/// `onExit` of a script process (`settle()` of `runner.ts`). Core sends the
/// `exitParams` plus `{resourceId, processKey, key, status, exitCode,
/// signal, log, truncated}`; the log is the retained head as `[{stream,
/// text}]`.
fn settle_run(ctx: &Ctx, params: Value) -> R {
    let p = object(&params)?;
    let resource_id = req_str(&p, "resourceId")?;
    let run_id = req_str(&p, "runId")?;
    let script_id = req_str(&p, "scriptId")?;
    let (status, exit_code) = match p.get("status").and_then(Value::as_str) {
        Some("success") => ("success", json!(0)),
        Some("cancelled") => ("cancelled", Value::Null),
        _ => ("failed", p.get("exitCode").cloned().unwrap_or(Value::Null)),
    };
    let mut segments: Vec<(u8, String)> = Vec::new();
    for part in p.get("log").and_then(Value::as_array).into_iter().flatten() {
        let tag = if part["stream"] == "stderr" { 1 } else { 0 };
        let Some(text) = part["text"].as_str().filter(|t| !t.is_empty()) else { continue };
        match segments.last_mut() {
            Some((last, tail)) if *last == tag => tail.push_str(text),
            _ => segments.push((tag, text.to_owned())),
        }
    }
    let truncated = p.get("truncated") == Some(&Value::Bool(true));
    settle(ctx, (&resource_id, &run_id, &script_id), status, exit_code, segments, truncated);
    Ok(json!({ "settled": true }))
}

fn cancel_run(ctx: &Ctx, params: Value) -> R {
    with_schema(ctx, params, |ctx, p| {
        req_str(&p, "resourceId")?;
        let run_id = req_str(&p, "runId")?;
        let killed = ctx.op("process.kill", json!({ "key": run_id }))?;
        Ok(json!({ "cancelled": killed["killed"] == Value::Bool(true) }))
    })
}

fn list_runs(ctx: &Ctx, params: Value) -> R {
    with_schema(ctx, params, |ctx, p| {
        let resource_id = req_str(&p, "resourceId")?;
        let script_id = req_str(&p, "scriptId")?;
        let limit = match p.get("limit") {
            None => RUN_HISTORY_LIMIT,
            Some(v) if is_int(v) && (1.0..=200.0).contains(&v.as_f64().unwrap_or(0.0)) => v.as_f64().unwrap_or(0.0) as i64,
            Some(_) => return Err(params_invalid()),
        };
        let rows = Db::new(ctx, &resource_id).find("runs", RUN_BOOLS, &[("script_id", json!(script_id))], &[("started_at", "desc")], Some(limit))?;
        Ok(Value::Array(rows.iter().map(|r| shape(r, RUN_SUMMARY_SHAPE).map(Value::Object)).collect::<Result<_, _>>()?))
    })
}

fn get_run(ctx: &Ctx, params: Value) -> R {
    with_schema(ctx, params, |ctx, p| {
        let resource_id = req_str(&p, "resourceId")?;
        let run_id = req_str(&p, "runId")?;
        let Some(row) = Db::new(ctx, &resource_id).find_by_id("runs", RUN_BOOLS, &run_id)? else { return Ok(Value::Null) };
        let segments = parse_segments(&row["log_json"]);
        let log: String = segments.iter().map(|s| s[1].as_str().unwrap_or_default()).collect();
        // Zod: `[z.number().int(), z.string()]` tuples.
        if !segments.iter().all(|s| is_int(&s[0])) {
            return Err(returns_invalid());
        }
        let mut out = shape(&row, RUN_SUMMARY_SHAPE)?;
        out.insert("log".into(), json!(log));
        out.insert("segments".into(), Value::Array(segments));
        Ok(Value::Object(out))
    })
}

fn pin_run(ctx: &Ctx, params: Value) -> R {
    with_schema(ctx, params, |ctx, p| {
        let resource_id = req_str(&p, "resourceId")?;
        let run_id = req_str(&p, "runId")?;
        let pinned = match p.get("pinned") {
            None => true,
            Some(Value::Bool(b)) => *b,
            Some(_) => return Err(params_invalid()),
        };
        let db = Db::new(ctx, &resource_id);
        if db.find_by_id("runs", RUN_BOOLS, &run_id)?.is_none() {
            return Err(fail("RUN_NOT_FOUND"));
        }
        let mut patch = Map::new();
        patch.insert("is_pinned".into(), json!(pinned));
        let row = db.update("runs", RUN_BOOLS, &run_id, &patch)?;
        Ok(Value::Object(shape(&row, RUN_SUMMARY_SHAPE)?))
    })
}

fn delete_run(ctx: &Ctx, params: Value) -> R {
    with_schema(ctx, params, |ctx, p| {
        let resource_id = req_str(&p, "resourceId")?;
        let run_id = req_str(&p, "runId")?;
        if is_run_active(ctx, &run_id)? {
            return Err(fail("RUN_ACTIVE"));
        }
        Db::new(ctx, &resource_id).delete("runs", &run_id)?;
        Ok(json!({ "ok": true }))
    })
}
