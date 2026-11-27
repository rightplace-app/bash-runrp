// applets/bash-run/src/lib/run-status.ts
//
// Lives here, not in entities/, because `mount.tsx` feeds
// `Object.values(entities)` straight into `defineApplet({ entities })`.
// Anything runtime-valued exported from the entities barrel would be
// handed to the SDK as if it were an EntityDef.

import { z } from "zod";

export const RUN_STATUSES = [
  "running",
  "success",
  "failed",
  "cancelled",
  /** Left mid-flight by a sidecar restart — see runner.ts. */
  "interrupted",
] as const;

export const RunStatus = z.enum(RUN_STATUSES);
export type RunStatusValue = (typeof RUN_STATUSES)[number];

/** The child process is no longer alive. */
export function isSettled(status: string): boolean {
  return status !== "running";
}

/** Did the run reach a clean exit? */
export function isOk(status: string): boolean {
  return status === "success";
}
