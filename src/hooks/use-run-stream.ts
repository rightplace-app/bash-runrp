// applets/bash-run/src/hooks/use-run-stream.ts
//
// Owns "what is the current run of each script, and what has it printed".
//
// Chunks arrive from the sidecar every ~60ms. Calling setState per chunk
// would re-render the whole card list on every batch, so incoming text
// lands in a ref and one rAF-scheduled commit publishes it. A script that
// prints a megabyte still repaints at most once per frame.
//
// Three writers race for each script's slot and none of them can be
// ordered against the others:
//   - the `bashRun.status` "running" event (host → webview, async)
//   - `startRun`'s return value, which carries the resolved cwd
//   - the mount-time restore of the last run from history
// So every write goes through one `upsert` with explicit precedence:
// same runId merges (never resetting collected output), a newer runId
// replaces, an older one is dropped. That is what keeps a stale restore
// from wiping the run the user just started, and a late `running` event
// from erasing output that already arrived.

import { useCallback, useEffect, useRef, useState } from "react";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";

import { appendSegment, streamTag, type LogSegment } from "../lib/log.js";
import type { RunStatusValue } from "../lib/run-status.js";

export interface LiveRun {
  runId: string;
  scriptId: string;
  status: RunStatusValue;
  exitCode: number | null;
  segments: LogSegment[];
  startedAt: number;
  finishedAt: number | null;
  cwd: string;
}

/** Everything but the identity is optional — writers know different parts. */
export type RunPatch = Pick<LiveRun, "runId" | "scriptId"> & Partial<LiveRun>;

interface OutputPayload {
  resourceId: string;
  runId: string;
  scriptId: string;
  stream: "stdout" | "stderr";
  chunk: string;
}

interface StatusPayload {
  resourceId: string;
  runId: string;
  scriptId: string;
  status: RunStatusValue;
  exitCode: number | null;
}

export interface RunStream {
  /** scriptId → the run the card should be showing. */
  runs: Record<string, LiveRun>;
  /** Merge a run into its script's slot. See the precedence note above. */
  upsert(patch: RunPatch): void;
  /** Drop a script's run (card cleared, or script deleted). */
  clear(scriptId: string): void;
}

function blank(patch: RunPatch): LiveRun {
  return {
    runId: patch.runId,
    scriptId: patch.scriptId,
    status: patch.status ?? "running",
    exitCode: patch.exitCode ?? null,
    segments: patch.segments ?? [],
    startedAt: patch.startedAt ?? Date.now(),
    finishedAt: patch.finishedAt ?? null,
    cwd: patch.cwd ?? "",
  };
}

export function useRunStream(ctx: AppletCtx, resourceId: string): RunStream {
  const [runs, setRuns] = useState<Record<string, LiveRun>>({});

  // Authoritative between frames; `runs` is a published snapshot of it.
  const modelRef = useRef<Record<string, LiveRun>>({});
  const frameRef = useRef<number | null>(null);

  const commit = useCallback(() => {
    frameRef.current = null;
    // Shallow-clone the map and each run so React sees new identities;
    // segment arrays are mutated in place by `appendSegment` for O(1)
    // appends, hence the slice.
    const next: Record<string, LiveRun> = {};
    for (const [k, v] of Object.entries(modelRef.current)) {
      next[k] = { ...v, segments: v.segments.slice() };
    }
    setRuns(next);
  }, []);

  const schedule = useCallback(() => {
    if (frameRef.current != null) return;
    frameRef.current = requestAnimationFrame(commit);
  }, [commit]);

  const upsert = useCallback(
    (patch: RunPatch) => {
      const existing = modelRef.current[patch.scriptId];

      if (!existing) {
        modelRef.current[patch.scriptId] = blank(patch);
        schedule();
        return;
      }

      if (existing.runId === patch.runId) {
        // Same run: merge known fields. `segments` is never taken from a
        // patch — the live array is the only accumulator, and a patch
        // that carries `[]` (e.g. a late "running" event) would erase
        // output that has already streamed in.
        const { segments: incoming, ...rest } = patch;
        const target = existing as unknown as Record<string, unknown>;
        for (const [k, v] of Object.entries(rest)) {
          if (v !== undefined) target[k] = v;
        }
        // A restore from history is the one writer that legitimately
        // supplies segments, and only when nothing has streamed yet.
        if (incoming && incoming.length && existing.segments.length === 0) {
          existing.segments = incoming.slice();
        }
        schedule();
        return;
      }

      // Different run. Newer wins; an older one (a stale history restore
      // landing after a fresh run began) is dropped.
      const incomingStartedAt = patch.startedAt ?? Date.now();
      if (incomingStartedAt < existing.startedAt) return;
      modelRef.current[patch.scriptId] = blank(patch);
      schedule();
    },
    [schedule],
  );

  const clear = useCallback(
    (scriptId: string) => {
      delete modelRef.current[scriptId];
      schedule();
    },
    [schedule],
  );

  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];

    const onOutput = (raw: unknown) => {
      const p = raw as OutputPayload | undefined;
      if (!p || p.resourceId !== resourceId) return;
      const run = modelRef.current[p.scriptId];
      // Unknown or superseded run — a late chunk from a run this card is
      // no longer showing. Dropping it is the whole point of the guard.
      if (!run || run.runId !== p.runId) return;
      appendSegment(run.segments, streamTag(p.stream), p.chunk);
      schedule();
    };

    const onStatus = (raw: unknown) => {
      const p = raw as StatusPayload | undefined;
      if (!p || p.resourceId !== resourceId) return;
      upsert({
        runId: p.runId,
        scriptId: p.scriptId,
        status: p.status,
        exitCode: p.exitCode,
        ...(p.status === "running" ? {} : { finishedAt: Date.now() }),
      });
    };

    void (async () => {
      const off1 = await ctx.sdk.events.listen("bashRun.output", onOutput);
      const off2 = await ctx.sdk.events.listen("bashRun.status", onStatus);
      if (disposed) {
        off1();
        off2();
        return;
      }
      unlisteners.push(off1, off2);
    })();

    return () => {
      disposed = true;
      for (const off of unlisteners) {
        try {
          off();
        } catch {
          /* stale eventId after HMR — harmless */
        }
      }
      if (frameRef.current != null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };
  }, [ctx, resourceId, schedule, upsert]);

  return { runs, upsert, clear };
}
