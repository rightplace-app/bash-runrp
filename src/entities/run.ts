// applets/bash-run/src/entities/run.ts

import { defineEntity } from "@rightplace/applet-sdk/v2";
import { z } from "zod";

import { DB_FILENAME } from "../lib/schema.js";
import { RunStatus } from "../lib/run-status.js";

export const Run = defineEntity({
  name: "runs",
  storage: "sqlite",
  filename: DB_FILENAME,
  primaryKey: "id",
  schema: z.object({
    id: z.string(),
    script_id: z.string(),
    status: RunStatus,
    exit_code: z.number().int().nullable(),
    /** Resolved absolute cwd, kept for the history metadata block. */
    cwd: z.string(),
    /** JSON object of the variable values this run was launched with. */
    values_json: z.string(),
    /** JSON `[stream, text][]` — see lib/log.ts. Flattened by `getRun`. */
    log_json: z.string(),
    started_at: z.number().int(),
    finished_at: z.number().int().nullable(),
    /** "Save into history" — exempts the run from pruning. */
    is_pinned: z.boolean(),
  }),
  indexes: [],
});

export type RunRow = z.infer<typeof Run.schema>;
