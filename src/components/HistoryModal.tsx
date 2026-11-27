// applets/bash-run/src/components/HistoryModal.tsx
//
// Stepped: a list of runs, and — on clicking one — that run's metadata
// and log. The back chevron returns to the list; the list keeps its
// filter and scroll because it never unmounts.
//
// Logs are large, so the list only ever holds summaries (`listRuns`
// omits log_json). The detail step fetches the one run it needs.

import { useCallback, useEffect, useState } from "react";
import { Button, Modal, SegmentedToggle } from "@rightplace/ui";
import { ChevronLeft, ChevronRight, Loader2, Pin, PinOff, Trash2 } from "lucide-react";

import LogPane from "./LogPane.js";
import StatusGlyph from "./StatusGlyph.js";
import { formatDuration, formatRelative, formatStamp } from "../lib/format.js";
import type { LogSegment } from "../lib/log.js";
import type { RunStatusValue } from "../lib/run-status.js";

export interface RunSummary {
  id: string;
  script_id: string;
  status: RunStatusValue;
  exit_code: number | null;
  cwd: string;
  values_json: string;
  started_at: number;
  finished_at: number | null;
  is_pinned: boolean;
}

export interface RunDetail extends RunSummary {
  log: string;
  segments: LogSegment[];
}

type Filter = "all" | "success" | "failed";

interface Props {
  open: boolean;
  scriptName: string;
  scriptId: string;
  onClose: () => void;
  listRuns: (scriptId: string) => Promise<RunSummary[]>;
  getRun: (runId: string) => Promise<RunDetail | null>;
  pinRun: (runId: string, pinned: boolean) => Promise<void>;
  deleteRun: (runId: string) => Promise<void>;
}

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: "all", label: "All" },
  { value: "success", label: "Success" },
  { value: "failed", label: "Failed" },
];

/** `failed` groups the unhappy endings — a cancel and a restart-kill are
 *  both "didn't succeed" from the user's point of view. */
function matches(filter: Filter, status: RunStatusValue): boolean {
  if (filter === "all") return true;
  if (filter === "success") return status === "success";
  return status === "failed" || status === "cancelled" || status === "interrupted";
}

export default function HistoryModal({
  open,
  scriptName,
  scriptId,
  onClose,
  listRuns,
  getRun,
  pinRun,
  deleteRun,
}: Props) {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<RunDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setRuns(await listRuns(scriptId));
    } finally {
      setLoading(false);
    }
  }, [listRuns, scriptId]);

  useEffect(() => {
    if (!open) return;
    setSelected(null);
    void refresh();
  }, [open, refresh]);

  async function openRun(runId: string) {
    setLoadingDetail(true);
    try {
      setSelected(await getRun(runId));
    } finally {
      setLoadingDetail(false);
    }
  }

  async function togglePin(run: RunSummary) {
    await pinRun(run.id, !run.is_pinned);
    await refresh();
    if (selected?.id === run.id) {
      setSelected({ ...selected, is_pinned: !run.is_pinned });
    }
  }

  async function remove(runId: string) {
    await deleteRun(runId);
    if (selected?.id === runId) setSelected(null);
    await refresh();
  }

  const visible = runs.filter((r) => matches(filter, r.status));

  return (
    <Modal open={open} onClose={onClose} maxWidth={720}>
      <div className="comp-bash-run-history-modal">
        <Modal.Header>
          {selected ? (
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="comp-bash-run-history-modal__back flex items-center gap-1 opacity-70 hover:opacity-100"
            >
              <ChevronLeft size={14} />
              History for &quot;{scriptName}&quot;
            </button>
          ) : (
            <>History for &quot;{scriptName}&quot;</>
          )}
        </Modal.Header>

        <Modal.Body>
          {selected ? (
            <RunDetailView run={selected} onTogglePin={() => void togglePin(selected)} />
          ) : (
            <>
              <div className="comp-bash-run-history-modal__toolbar flex items-center justify-between">
                <SegmentedToggle<Filter>
                  value={filter}
                  onChange={setFilter}
                  options={FILTERS}
                />
                <span className="comp-bash-run-history-modal__count opacity-70">
                  {visible.length} of {runs.length}
                </span>
              </div>

              {loading ? (
                <div className="comp-bash-run-history-modal__loading flex items-center justify-center py-10 opacity-70">
                  <Loader2 size={16} className="animate-spin" />
                </div>
              ) : visible.length === 0 ? (
                <p className="comp-bash-run-history-modal__empty py-10 text-center opacity-70">
                  {runs.length === 0
                    ? "This script hasn't run yet."
                    : "No runs match this filter."}
                </p>
              ) : (
                <ul className="comp-bash-run-history-modal__list flex max-h-[52vh] flex-col overflow-y-auto">
                  {visible.map((run) => (
                    <li
                      key={run.id}
                      data-rp-id={run.id}
                      data-rp-type="bash-run.run"
                      data-rp-label={`${run.status} run of ${scriptName}`}
                      className="comp-bash-run-history-modal__row flex items-center gap-2 rounded-md px-2 py-2 hover:bg-foreground/[0.04]"
                    >
                      <button
                        type="button"
                        onClick={() => void openRun(run.id)}
                        className="comp-bash-run-history-modal__row-main flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <StatusGlyph status={run.status} />
                        <span className="comp-bash-run-history-modal__when w-24 shrink-0 opacity-70">
                          {formatRelative(run.started_at)}
                        </span>
                        <span className="comp-bash-run-history-modal__duration w-20 shrink-0 opacity-70">
                          {formatDuration(run.started_at, run.finished_at) || "—"}
                        </span>
                        <span className="comp-bash-run-history-modal__exit min-w-0 flex-1 truncate opacity-70">
                          {run.exit_code == null
                            ? run.status === "running"
                              ? "running…"
                              : ""
                            : `exit ${run.exit_code}`}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void togglePin(run)}
                        aria-label={run.is_pinned ? "Unpin run" : "Save into history"}
                        title={run.is_pinned ? "Unpin run" : "Save into history"}
                        className="comp-bash-run-history-modal__pin rounded p-1 opacity-70 hover:opacity-100 hover:bg-foreground/[0.06]"
                      >
                        {run.is_pinned ? <Pin size={13} /> : <PinOff size={13} />}
                      </button>
                      <button
                        type="button"
                        onClick={() => void remove(run.id)}
                        aria-label="Delete run"
                        title="Delete run"
                        disabled={run.status === "running"}
                        className="comp-bash-run-history-modal__delete rounded p-1 opacity-70 hover:opacity-100 hover:bg-foreground/[0.06] disabled:opacity-70"
                      >
                        <Trash2 size={13} />
                      </button>
                      <ChevronRight size={13} className="opacity-70" />
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}

          {loadingDetail ? (
            <div className="comp-bash-run-history-modal__loading-detail flex items-center justify-center py-4 opacity-70">
              <Loader2 size={14} className="animate-spin" />
            </div>
          ) : null}
        </Modal.Body>

        <Modal.Footer>
          <Button type="button" variant="outline" size="lg" onClick={onClose} className="flex-1">
            Close
          </Button>
        </Modal.Footer>
      </div>
    </Modal>
  );
}

function RunDetailView({ run, onTogglePin }: { run: RunDetail; onTogglePin: () => void }) {
  let values: Record<string, string> = {};
  try {
    values = JSON.parse(run.values_json) as Record<string, string>;
  } catch {
    values = {};
  }
  const entries = Object.entries(values);

  return (
    <div className="comp-bash-run-history-detail flex flex-col gap-3">
      <dl className="comp-bash-run-history-detail__meta grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        <Meta label="Status">
          <span className="flex items-center gap-1.5">
            <StatusGlyph status={run.status} size={13} />
            {run.status}
            {run.exit_code != null ? ` (exit ${run.exit_code})` : ""}
          </span>
        </Meta>
        <Meta label="Started">{formatStamp(run.started_at)}</Meta>
        <Meta label="Finished">{formatStamp(run.finished_at)}</Meta>
        <Meta label="Duration">
          {formatDuration(run.started_at, run.finished_at) || "—"}
        </Meta>
        <Meta label="Folder">
          <code className="break-all">{run.cwd}</code>
        </Meta>
        {entries.length ? (
          <Meta label="Values">
            <span className="break-all">
              {entries.map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(", ")}
            </span>
          </Meta>
        ) : null}
      </dl>

      <div className="comp-bash-run-history-detail__actions flex justify-end">
        <button
          type="button"
          onClick={onTogglePin}
          className="comp-bash-run-history-detail__pin flex items-center gap-1 rounded px-2 py-1 opacity-70 hover:opacity-100 hover:bg-foreground/[0.06]"
        >
          {run.is_pinned ? <Pin size={12} /> : <PinOff size={12} />}
          {run.is_pinned ? "Saved in history" : "Save into history"}
        </button>
      </div>

      <LogPane segments={run.segments} heightClassName="h-[40vh]" emptyText="This run produced no output." />
    </div>
  );
}

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="comp-bash-run-history-detail__dt opacity-70">{label}</dt>
      <dd className="comp-bash-run-history-detail__dd min-w-0">{children}</dd>
    </>
  );
}
