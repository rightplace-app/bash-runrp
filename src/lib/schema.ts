// applets/bash-run/src/lib/schema.ts
//
// Authoritative SQL schema for the Bash Run applet's per-resource
// `bash.db`. Applied by `initResource` (explicit call from the add form)
// and by the `resource-created` lifecycle hook; both dedupe through the
// per-DB migrations ledger, so running them twice is a no-op.
//
// PRAGMAs (journal_mode=WAL, foreign_keys=ON) are applied by the
// projectDb connection cache — not part of these migrations.
//
// Design: docs/superpowers/specs/2026-07-10-bash-run-applet-design.md §6

export interface SchemaMigration {
  /** Stable id recorded in the per-DB migrations ledger. */
  id: string;
  /** Multi-statement SQL applied by projectDb.migrate. */
  sql: string;
}

export const DB_FILENAME = "bash.db";

/** Unpinned runs beyond this count (per script) are pruned after each run. */
export const RUN_HISTORY_LIMIT = 50;

export const SCHEMA_MIGRATIONS: SchemaMigration[] = [
  {
    id: "001-init",
    sql: `
      CREATE TABLE IF NOT EXISTS scripts (
          id          TEXT PRIMARY KEY,
          name        TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          folder      TEXT NOT NULL DEFAULT '',
          body        TEXT NOT NULL DEFAULT '',
          sort_order  INTEGER NOT NULL DEFAULT 0,
          created_at  INTEGER NOT NULL,
          updated_at  INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS script_vars (
          id            TEXT PRIMARY KEY,
          script_id     TEXT NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
          name          TEXT NOT NULL,
          default_value TEXT NOT NULL DEFAULT '',
          saved_value   TEXT,
          sort_order    INTEGER NOT NULL DEFAULT 0,
          UNIQUE(script_id, name)
      );

      -- log_json: ordered [stream, text] segments (see lib/log.ts), not a
      -- flat transcript, so stderr stays tintable in the history modal.
      CREATE TABLE IF NOT EXISTS runs (
          id          TEXT PRIMARY KEY,
          script_id   TEXT NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
          status      TEXT NOT NULL,
          exit_code   INTEGER,
          cwd         TEXT NOT NULL DEFAULT '',
          values_json TEXT NOT NULL DEFAULT '{}',
          log_json    TEXT NOT NULL DEFAULT '[]',
          started_at  INTEGER NOT NULL,
          finished_at INTEGER,
          is_pinned   INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_runs_script ON runs(script_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_script_vars_script ON script_vars(script_id);
    `,
  },
];
