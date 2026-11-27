// applets/bash-run/src/events.ts
//
// Output leaves a run out-of-band: `startRun` returns a `runId` in
// milliseconds, then the child's stdout/stderr arrives here in batches
// until a terminal `bashRun.status` lands. See spec §3 / §7 for why the
// method cannot simply await the process.
//
// The page keys its live buffer by `runId`, so a late chunk from a
// previous run can never bleed into the current one.
//
// Re-exported as a namespace from `index.node.ts` so the sidecar Loader
// finds these defs and calls `bindRuntime` before any method body runs.

import { defineEvent } from "@rightplace/applet-sdk/v2";
import { z } from "zod";

import { RunStatus } from "./lib/run-status.js";

// Both carry `resourceId`: the host event bus is global, so two Bash Run
// applets open in one project would otherwise see each other's output.
// Listeners filter on it before touching state.

/** One coalesced batch of child output (~60ms or 8KB worth). */
export const runOutput = defineEvent(
  "bashRun.output",
  z.object({
    resourceId: z.string(),
    runId: z.string(),
    scriptId: z.string(),
    stream: z.enum(["stdout", "stderr"]),
    chunk: z.string(),
  }),
);

/** Fires once on spawn (`running`) and once when the child settles. */
export const runStatus = defineEvent(
  "bashRun.status",
  z.object({
    resourceId: z.string(),
    runId: z.string(),
    scriptId: z.string(),
    status: RunStatus,
    exitCode: z.number().int().nullable(),
  }),
);
