//! TS-vs-Rust parity. `parity.json` was recorded by running bash-run's real
//! Node entry (`registerMethods` of `../src/index.node.ts`, so the
//! `ensureSchema` wrapper and the Zod checks ran) on the real host ctx
//! (`createHostCtx`, shared realm) over a fake transport serving an
//! in-memory bash.db. Child processes were simulated by the P1 op contract:
//! the fake `spawn` is recorded as the `process.start` Core receives, the
//! RUNNING-map lookups as `process.status` / `process.kill` / `process.list`,
//! `existsSync` as the `cmd_fs_stat` probe; what `settle()` did after the
//! child closed is the `settleRun` step, with the onExit params P1 delivers
//! (the retained head of the driven output). Output batches are Core's
//! emission and are not replayed.
//!
//! Each Rust call must match the next recorded call exactly (op and params)
//! and gets the recorded reply. `dbMigrate` is compared apart: the Node
//! wrapper migrated once per module instance, the port migrates on every
//! call (`schemaReady` retired, desktop-design.md §23.3.2) under a lock.

use super::*;
use rp_applet_guest::testing::set_op_handler;
use std::cell::RefCell;
use std::collections::VecDeque;
use std::rc::Rc;

/// Undo the recorder's `{"$rle": [[text, count], ...]}` string compression.
fn expand(v: Value) -> Value {
    match v {
        Value::Object(o) if o.len() == 1 && o.contains_key("$rle") => {
            let mut s = String::new();
            for part in o["$rle"].as_array().unwrap() {
                s.push_str(&part[0].as_str().unwrap().repeat(part[1].as_u64().unwrap() as usize));
            }
            Value::String(s)
        }
        Value::Object(o) => Value::Object(o.into_iter().map(|(k, v)| (k, expand(v))).collect()),
        Value::Array(a) => Value::Array(a.into_iter().map(expand).collect()),
        other => other,
    }
}

fn handler(verb: &str) -> rp_applet_guest::Handler {
    RP_METHODS.iter().find(|(v, _)| *v == verb).unwrap_or_else(|| panic!("no verb {verb}")).1
}

fn brief(v: &Value) -> String {
    let s = v.to_string();
    if s.len() > 400 {
        format!("{}…", &s[..s.char_indices().take_while(|(i, _)| *i < 400).last().map_or(0, |(i, _)| i)])
    } else {
        s
    }
}

#[test]
fn replays_every_recorded_typescript_case() {
    let cases: Vec<Value> = serde_json::from_str::<Vec<Value>>(include_str!("../parity.json")).unwrap().into_iter().map(expand).collect();
    assert!(cases.len() >= 50, "{} cases", cases.len());
    let mut steps_checked = 0;
    for case in &cases {
        let name = case["name"].as_str().unwrap();
        TEST_NOW.with(|n| n.set(case["now"].as_i64().unwrap()));
        TEST_UUIDS.with(|u| *u.borrow_mut() = case["uuids"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_owned()).collect());
        for step in case["steps"].as_array().unwrap() {
            let verb = step["verb"].as_str().unwrap();
            let label = format!("{name} / {verb}");
            let expected: Rc<RefCell<VecDeque<Value>>> =
                Rc::new(RefCell::new(step["calls"].as_array().unwrap().iter().filter(|c| c["op"] != "dbMigrate").cloned().collect()));
            let ts_migrates = step["calls"].as_array().unwrap().iter().filter(|c| c["op"] == "dbMigrate").count();
            let mut migrate_errors: VecDeque<Option<String>> =
                step["calls"].as_array().unwrap().iter().filter(|c| c["op"] == "dbMigrate").map(|c| c["error"].as_str().map(str::to_owned)).collect();
            let ops: Rc<RefCell<Vec<String>>> = Rc::default();
            let (queue, seen, label_in) = (expected.clone(), ops.clone(), label.clone());
            set_op_handler(move |op, params| {
                seen.borrow_mut().push(op.to_owned());
                match op {
                    "lock.acquire" => return Ok(json!({ "lockRef": "L1" })),
                    "lock.release" => return Ok(json!({ "released": true })),
                    "dbMigrate" => {
                        assert_eq!(params["migrations"][0]["sql"], MIGRATION_SQL, "{label_in}");
                        return match migrate_errors.pop_front().flatten() {
                            Some(message) => Err(("failed".to_owned(), message)),
                            None => Ok(json!({ "applied": [] })),
                        };
                    }
                    _ => {}
                }
                let next = queue.borrow_mut().pop_front().unwrap_or_else(|| panic!("{label_in}: unexpected {op} {}", brief(params)));
                assert_eq!(next["op"], op, "{label_in}: op order; got {op} {}", brief(params));
                assert!(next["params"] == *params, "{label_in}: {op} params\n  ts:   {}\n  rust: {}", brief(&next["params"]), brief(params));
                match next.get("error").and_then(Value::as_str) {
                    Some(message) => Err((next["code"].as_str().unwrap_or("failed").to_owned(), message.to_owned())),
                    None => Ok(next["reply"].clone()),
                }
            });
            let ctx = Ctx { applet_id: APPLET_ID.to_owned(), resource_id: step["params"]["resourceId"].as_str().map(str::to_owned) };
            let outcome = handler(verb)(&ctx, step["params"].clone());
            let left: Vec<Value> = expected.borrow().iter().cloned().collect();
            assert!(left.is_empty(), "{label}: calls not made: {}", left.iter().map(brief).collect::<Vec<_>>().join("\n"));
            // Migration: before anything else whenever Node's wrapper saw a resourceId.
            let ops = ops.borrow();
            let migrated = ops.iter().filter(|o| *o == "dbMigrate").count();
            let wants = verb != "settleRun" && step["params"]["resourceId"].as_str().is_some_and(|r| !r.is_empty());
            if wants {
                assert!(migrated >= ts_migrates.max(1), "{label}: migrations {migrated} < {ts_migrates}");
                assert_eq!(ops[..2], ["lock.acquire".to_owned(), "dbMigrate".to_owned()], "{label}: migrate first");
            } else {
                assert_eq!(migrated, ts_migrates, "{label}: migrations");
            }
            match outcome {
                Ok(value) => {
                    assert!(step["error"].is_null(), "{label}: expected error {}", step["error"]);
                    let mut value = value;
                    if verb == "health" {
                        assert_eq!(value["serverTs"], case["now"]);
                        value["serverTs"] = step["result"]["serverTs"].clone();
                    }
                    assert!(value == step["result"], "{label}: result\n  ts:   {}\n  rust: {}", brief(&step["result"]), brief(&value));
                }
                Err(error) => {
                    assert_eq!(Some(error.message.as_str()), step["error"].as_str(), "{label}: error message");
                    if let Some(code) = step["code"].as_str() {
                        assert_eq!(error.code.as_deref(), Some(code), "{label}: error code");
                    }
                }
            }
            steps_checked += 1;
        }
    }
    assert!(steps_checked >= 60, "{steps_checked} steps");
}

/// The recorded settle params come from the same output the driver fed the
/// fake child: Core's coalesced batches (what Node emitted) carry the same
/// text per stream as the retained head when nothing was truncated.
#[test]
fn recorded_output_matches_the_retained_head() {
    let cases: Vec<Value> = serde_json::from_str::<Vec<Value>>(include_str!("../parity.json")).unwrap().into_iter().map(expand).collect();
    for case in &cases {
        for step in case["steps"].as_array().unwrap().iter().filter(|s| s["verb"] == "settleRun") {
            if step["params"]["truncated"] == Value::Bool(true) {
                continue;
            }
            for stream in ["stdout", "stderr"] {
                let retained: String = step["params"]["log"].as_array().unwrap().iter().filter(|p| p["stream"] == stream).map(|p| p["text"].as_str().unwrap()).collect();
                assert_eq!(retained, step["coreOutput"][stream].as_str().unwrap(), "{} {stream}", case["name"]);
            }
        }
    }
}

#[test]
fn templates_follow_the_typescript_regex() {
    let mut values = Map::new();
    values.insert("a".into(), json!("1"));
    assert_eq!(substitute("x {{a}} {{ a }} {{\u{A0}a\t}} {{b}} {{1a}} {{a }", &values), "x 1 1 1 {{b}} {{1a}} {{a }");
    assert_eq!(parse_variables("{{b}}{{a}}{{b}}{{ c }}"), ["b", "a", "c"]);
    assert_eq!(unbound_variables("{{a}} {{z}}", &values), ["z"]);
}

#[test]
fn truncation_counts_utf16_units() {
    let notice = |segments: &[(u8, String)]| segments.last().map(|(_, t)| t.clone());
    let short = truncate_segments(vec![(0, "abc".into())], false);
    assert_eq!(short, vec![(0, "abc".to_owned())]);
    let forced = truncate_segments(vec![(0, "abc".into())], true);
    assert_eq!(notice(&forced).as_deref(), Some(TRUNCATION_NOTICE));
    let exact = truncate_segments(vec![(0, "a".repeat(MAX_LOG_CHARS))], false);
    assert_eq!(exact.len(), 1);
    let over = truncate_segments(vec![(0, "😀".repeat(MAX_LOG_CHARS / 2)), (1, "x".into())], false);
    assert_eq!(js::utf16_len(&over[0].1), MAX_LOG_CHARS);
    assert_eq!(over.len(), 2);
}
