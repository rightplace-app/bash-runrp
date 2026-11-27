// applets/bash-run/src/entities/script.ts

import { defineEntity } from "@rightplace/applet-sdk/v2";
import { z } from "zod";

import { DB_FILENAME } from "../lib/schema.js";

export const Script = defineEntity({
  name: "scripts",
  storage: "sqlite",
  filename: DB_FILENAME,
  primaryKey: "id",
  schema: z.object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    /** '' = project folder; relative = under it; absolute = itself. */
    folder: z.string(),
    /** Bash source, with `{{var}}` placeholders left intact. */
    body: z.string(),
    sort_order: z.number().int(),
    created_at: z.number().int(),
    updated_at: z.number().int(),
  }),
  indexes: [],
});

export type ScriptRow = z.infer<typeof Script.schema>;
