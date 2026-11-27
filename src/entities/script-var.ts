// applets/bash-run/src/entities/script-var.ts
//
// `saved_value` is the last value the user ran with. It is NOT written
// back into `default_value` — the two stay independent so "reset to
// default" always has somewhere to reset to. NULL means "no override".
// An empty string is a real override (the user cleared the field).

import { defineEntity } from "@rightplace/applet-sdk/v2";
import { z } from "zod";

import { DB_FILENAME } from "../lib/schema.js";

export const ScriptVar = defineEntity({
  name: "script_vars",
  storage: "sqlite",
  filename: DB_FILENAME,
  primaryKey: "id",
  schema: z.object({
    id: z.string(),
    script_id: z.string(),
    /** Bare name — `a` for the placeholder `{{a}}`. */
    name: z.string(),
    default_value: z.string(),
    saved_value: z.string().nullable(),
    sort_order: z.number().int(),
  }),
  indexes: [],
});

export type ScriptVarRow = z.infer<typeof ScriptVar.schema>;
