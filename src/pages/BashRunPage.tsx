// applets/bash-run/src/pages/BashRunPage.tsx
//
// The applet's only page: a toolbar and a stack of accordion cards.
//
// All backend work goes through `ctx.methods["@rightplace/bash-run.<verb>"]`.
// The proxy injects `resourceId` for visible mounts, but we pass it
// explicitly so the same call shape works from anywhere.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAtom } from "jotai";
import { Button, useConfirm, useToast } from "@rightplace/ui";
import { Loader2, Plus, Terminal } from "lucide-react";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";

import ScriptCard, { type CardScript } from "../components/ScriptCard.js";
import ScriptEditorModal, { type ScriptDraft } from "../components/ScriptEditorModal.js";
import RunValuesModal from "../components/RunValuesModal.js";
import HistoryModal, {
  type RunDetail,
  type RunSummary,
} from "../components/HistoryModal.js";
import { useRunStream } from "../hooks/use-run-stream.js";
import { expandedScriptIdsAtom } from "../state/atoms.js";

interface Props {
  ctx: AppletCtx;
}

type Methods = Record<string, (params: Record<string, unknown>) => Promise<unknown>>;

export default function BashRunPage({ ctx }: Props) {
  const resourceId = ctx.resourceId ?? "";
  const methods = ctx.methods as unknown as Methods;
  const call = useCallback(
    <T,>(verb: string, params: Record<string, unknown> = {}) =>
      methods[`@rightplace/bash-run.${verb}`]!({
        resourceId,
        ...params,
      }) as Promise<T>,
    [methods, resourceId],
  );

  const showToast = useToast();
  const confirm = useConfirm();
  const { runs, upsert, clear } = useRunStream(ctx, resourceId);

  const [scripts, setScripts] = useState<CardScript[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedIds, setExpandedIds] = useAtom(expandedScriptIdsAtom);

  const [editing, setEditing] = useState<{ open: boolean; draft: ScriptDraft | null }>({
    open: false,
    draft: null,
  });
  const [valuesFor, setValuesFor] = useState<CardScript | null>(null);
  const [historyFor, setHistoryFor] = useState<CardScript | null>(null);

  const expanded = useMemo(() => new Set(expandedIds), [expandedIds]);

  const reportError = useCallback(
    (title: string, err: unknown) => {
      showToast({
        title,
        message: err instanceof Error ? err.message : String(err),
        severity: "error",
      });
    },
    [showToast],
  );

  const refresh = useCallback(async () => {
    try {
      setScripts(await call<CardScript[]>("listScripts"));
    } catch (err) {
      reportError("Could not load scripts", err);
    } finally {
      setLoading(false);
    }
  }, [call, reportError]);

  // `initResource` before the first read. It is idempotent (the migration
  // ledger dedupes) and it does one thing nothing else can: rewrites runs
  // still marked `running` that no live sidecar owns.
  //
  // A sidecar hot-reload drops the in-memory child map and orphans its
  // children. Without this sweep at mount, the restore below would seed a
  // `running` run whose process is long dead and the card would spin
  // forever. The resource-created lifecycle hook can't cover it — that
  // fires once, at creation, not after a reload.
  useEffect(() => {
    void (async () => {
      try {
        await call("initResource");
      } catch {
        // Schema is normally already in place from the lifecycle hook;
        // a failure here shouldn't block the page from loading.
      }
      await refresh();
    })();
  }, [call, refresh]);

  // Restore each script's most recent run so an expanded card shows its
  // last output after a remount instead of an empty console. A run still
  // marked `running` here belongs to this sidecar (initResource rewrites
  // orphans to `interrupted`), so live events keep flowing into it.
  //
  // `upsert` drops a restore whose run is older than one already live, so
  // a slow round-trip landing after the user hits Run is harmless.
  const scriptIds = useMemo(() => scripts.map((s) => s.id).join(","), [scripts]);
  useEffect(() => {
    if (scripts.length === 0) return;
    let cancelled = false;
    void (async () => {
      for (const script of scripts) {
        if (cancelled) return;
        try {
          const [latest] = await call<RunSummary[]>("listRuns", {
            scriptId: script.id,
            limit: 1,
          });
          if (!latest || cancelled) continue;
          const detail = await call<RunDetail | null>("getRun", { runId: latest.id });
          if (!detail || cancelled) continue;
          upsert({
            runId: detail.id,
            scriptId: detail.script_id,
            status: detail.status,
            exitCode: detail.exit_code,
            segments: detail.segments,
            startedAt: detail.started_at,
            finishedAt: detail.finished_at,
            cwd: detail.cwd,
          });
        } catch {
          // A script with no history, or a DB hiccup — the card just
          // shows its idle state. Never block the page on this.
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // Re-runs when the set of scripts changes, not on every list identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scriptIds, call, upsert]);

  const toggleExpand = useCallback(
    (id: string) => {
      setExpandedIds((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
      );
    },
    [setExpandedIds],
  );

  const expand = useCallback(
    (id: string) => {
      setExpandedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    },
    [setExpandedIds],
  );

  const startRun = useCallback(
    async (script: CardScript, values?: Record<string, string>) => {
      try {
        const res = await call<{ runId: string; cwd: string; unbound: string[] }>(
          "startRun",
          { scriptId: script.id, ...(values ? { values } : {}) },
        );
        // The `bashRun.status` event may already have created this run —
        // it carries no cwd, so fold in the one the method resolved.
        // Same runId, so `upsert` merges rather than resetting output.
        upsert({ runId: res.runId, scriptId: script.id, cwd: res.cwd });
        expand(script.id);
        if (res.unbound.length) {
          showToast({
            title: "Unbound placeholders",
            message: `${res.unbound.join(", ")} — left as-is in the script.`,
            severity: "warning",
          });
        }
      } catch (err) {
        reportError(`Could not run "${script.name}"`, err);
      }
    },
    [call, upsert, expand, showToast, reportError],
  );

  function onRunClicked(script: CardScript) {
    // No variables means nothing to fill in — skip straight to running.
    if (script.vars.length === 0) void startRun(script);
    else setValuesFor(script);
  }

  async function onCancel(script: CardScript) {
    const run = runs[script.id];
    if (!run) return;
    try {
      await call("cancelRun", { runId: run.runId });
    } catch (err) {
      reportError("Could not cancel the run", err);
    }
  }

  async function saveScript(draft: ScriptDraft) {
    if (draft.id) {
      await call("updateScript", {
        scriptId: draft.id,
        name: draft.name,
        description: draft.description,
        folder: draft.folder,
        body: draft.body,
        vars: draft.vars,
      });
    } else {
      await call("createScript", {
        name: draft.name,
        description: draft.description,
        folder: draft.folder,
        body: draft.body,
        vars: draft.vars,
      });
    }
    setEditing({ open: false, draft: null });
    await refresh();
  }

  async function duplicate(script: CardScript) {
    try {
      await call("createScript", {
        name: `${script.name} copy`,
        description: script.description,
        folder: script.folder,
        body: script.body,
        vars: script.vars.map((v) => ({ name: v.name, default_value: v.default_value })),
      });
      await refresh();
    } catch (err) {
      reportError("Could not duplicate the script", err);
    }
  }

  async function remove(script: CardScript) {
    const ok = await confirm({
      title: `Delete "${script.name}"?`,
      description: "This permanently deletes the script and its entire run history.",
      confirmLabel: "Delete",
      variant: "danger",
    });
    if (!ok) return;
    try {
      await call("deleteScript", { scriptId: script.id });
      clear(script.id);
      setExpandedIds((prev) => prev.filter((x) => x !== script.id));
      await refresh();
    } catch (err) {
      reportError("Could not delete the script", err);
    }
  }

  const toDraft = (s: CardScript): ScriptDraft => ({
    id: s.id,
    name: s.name,
    description: s.description,
    folder: s.folder,
    body: s.body,
    vars: s.vars.map((v) => ({ name: v.name, default_value: v.default_value })),
  });

  return (
    <div className="page-bash-run flex h-full min-h-0 flex-col bg-background text-foreground">
      {/* The bar spans full width (border included); its content aligns to
          the same centered max-w-4xl column the cards use, so the count and
          the New-script button sit above the card edges, not the window's. */}
      <div
        className="page-bash-run__toolbar flex shrink-0 items-center border-b border-border px-3"
        style={{ height: "var(--toolbar-height)" }}
      >
        <div className="page-bash-run__toolbar-inner mx-auto flex w-full max-w-4xl items-center justify-between">
          <span className="page-bash-run__count flex items-center gap-1.5 opacity-70">
            <Terminal size={13} />
            {loading
              ? "Loading…"
              : `${scripts.length} script${scripts.length === 1 ? "" : "s"}`}
          </span>
          <Button
            type="button"
            variant="outline"
            onClick={() => setEditing({ open: true, draft: null })}
            className="page-bash-run__new"
          >
            <Plus size={13} />
            New script
          </Button>
        </div>
      </div>

      <div className="page-bash-run__body min-h-0 flex-1 overflow-y-auto p-3">
        {loading ? (
          <div className="page-bash-run__loading flex h-full items-center justify-center opacity-70">
            <Loader2 size={18} className="animate-spin" />
          </div>
        ) : scripts.length === 0 ? (
          <div className="page-bash-run__empty flex h-full flex-col items-center justify-center px-6 text-center"><div className="page-bash-run__empty-inner max-w-md">
            <Terminal size={26} className="mx-auto mb-3 opacity-70" />
            <p className="page-bash-run__empty-title mb-1 font-medium">No scripts yet</p>
            <p className="page-bash-run__empty-hint mb-4 opacity-70">
              Write a bash script once, give its inputs defaults with{" "}
              <code>{"{{name}}"}</code>, and run it whenever you need it.
            </p>
            <Button type="button" onClick={() => setEditing({ open: true, draft: null })}>
              <Plus size={13} />
              New script
            </Button>
            </div>
          </div>
        ) : (
          <div className="page-bash-run__list mx-auto flex w-full max-w-4xl flex-col gap-2">
            {scripts.map((script) => (
              <ScriptCard
                key={script.id}
                script={script}
                resourceId={resourceId}
                run={runs[script.id]}
                expanded={expanded.has(script.id)}
                onToggleExpand={() => toggleExpand(script.id)}
                onRun={() => onRunClicked(script)}
                onCancel={() => void onCancel(script)}
                onEdit={() => setEditing({ open: true, draft: toDraft(script) })}
                onDuplicate={() => void duplicate(script)}
                onDelete={() => void remove(script)}
                onHistory={() => setHistoryFor(script)}
              />
            ))}
          </div>
        )}
      </div>

      <ScriptEditorModal
        open={editing.open}
        initial={editing.draft}
        onClose={() => setEditing({ open: false, draft: null })}
        onSubmit={saveScript}
      />

      {valuesFor ? (
        <RunValuesModal
          open
          scriptName={valuesFor.name}
          vars={valuesFor.vars}
          onClose={() => setValuesFor(null)}
          onRun={async (values) => {
            const script = valuesFor;
            setValuesFor(null);
            // Remember the values for next time — without overwriting the
            // defaults, which `setScriptValues` leaves alone by design.
            await call("setScriptValues", { scriptId: script.id, values });
            await startRun(script, values);
            await refresh();
          }}
        />
      ) : null}

      {historyFor ? (
        <HistoryModal
          open
          scriptId={historyFor.id}
          scriptName={historyFor.name}
          onClose={() => setHistoryFor(null)}
          listRuns={(scriptId) => call<RunSummary[]>("listRuns", { scriptId })}
          getRun={(runId) => call<RunDetail | null>("getRun", { runId })}
          pinRun={async (runId, pinned) => {
            await call("pinRun", { runId, pinned });
          }}
          deleteRun={async (runId) => {
            await call("deleteRun", { runId });
          }}
        />
      ) : null}
    </div>
  );
}
