// applets/bash-run/src/components/ScriptCard.tsx
//
// One accordion card per script. Collapsed it stays two lines: title +
// description on the left, folder chip / status / Run on the right.
// Expanded it reveals the run's log and a metadata strip.
//
// The Run button becomes Cancel while the script is running — same
// affordance, same place, so the user never hunts for the stop control.

import { useMemo } from "react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@rightplace/ui";
import {
  ChevronRight,
  Copy,
  FolderOpen,
  History,
  MoreHorizontal,
  Pencil,
  Play,
  Square,
  Trash2,
} from "lucide-react";

import LogPane from "./LogPane.js";
import StatusGlyph, { type GlyphStatus } from "./StatusGlyph.js";
import { formatDuration, shortenPath } from "../lib/format.js";
import type { LiveRun } from "../hooks/use-run-stream.js";

export interface CardScript {
  id: string;
  name: string;
  description: string;
  folder: string;
  body: string;
  vars: Array<{ name: string; default_value: string; saved_value: string | null }>;
}

interface Props {
  script: CardScript;
  resourceId: string;
  run: LiveRun | undefined;
  expanded: boolean;
  onToggleExpand: () => void;
  onRun: () => void;
  onCancel: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onHistory: () => void;
}

export default function ScriptCard({
  script,
  resourceId,
  run,
  expanded,
  onToggleExpand,
  onRun,
  onCancel,
  onEdit,
  onDuplicate,
  onDelete,
  onHistory,
}: Props) {
  const status: GlyphStatus = run?.status ?? "idle";
  const running = status === "running";

  const folderLabel = useMemo(
    () => (script.folder ? shortenPath(script.folder) : "Project folder"),
    [script.folder],
  );

  return (
    <div
      data-rp-id={script.id}
      data-rp-type="bash-run.script"
      data-rp-label={script.name}
      data-rp-source={resourceId}
      className="comp-bash-run-card rounded-lg border border-border bg-card"
    >
      <div className="comp-bash-run-card__header flex items-center gap-2 px-2.5 py-2">
        <button
          type="button"
          onClick={onToggleExpand}
          aria-expanded={expanded}
          aria-label={expanded ? "Collapse" : "Expand"}
          className="comp-bash-run-card__chevron shrink-0 rounded p-1 opacity-70 hover:opacity-100 hover:bg-foreground/[0.06]"
        >
          <ChevronRight
            size={14}
            className={expanded ? "comp-bash-run-card__chevron-icon rotate-90" : undefined}
          />
        </button>

        <button
          type="button"
          onClick={onToggleExpand}
          className="comp-bash-run-card__identity min-w-0 flex-1 text-left"
        >
          <div className="comp-bash-run-card__name truncate font-medium">{script.name}</div>
          {script.description ? (
            <div className="comp-bash-run-card__description truncate opacity-70">
              {script.description}
            </div>
          ) : null}
        </button>

        <span
          title={script.folder || "Runs in the project folder"}
          className="comp-bash-run-card__folder hidden max-w-[180px] shrink-0 items-center gap-1 truncate rounded-md bg-foreground/[0.05] px-1.5 py-0.5 opacity-70 sm:flex"
        >
          <FolderOpen size={11} />
          <span className="truncate">{folderLabel}</span>
        </span>

        <StatusGlyph status={status} className="shrink-0" />

        {running ? (
          <button
            type="button"
            onClick={onCancel}
            className="comp-bash-run-card__cancel flex shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 py-1 hover:bg-foreground/[0.06]"
          >
            <Square size={11} />
            Cancel
          </button>
        ) : (
          <button
            type="button"
            onClick={onRun}
            className="comp-bash-run-card__run flex shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 py-1 hover:bg-foreground/[0.06]"
          >
            <Play size={11} />
            Run
          </button>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="More actions"
              className="comp-bash-run-card__menu shrink-0 rounded p-1 opacity-70 hover:opacity-100 hover:bg-foreground/[0.06]"
            >
              <MoreHorizontal size={14} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onEdit}>
              <Pencil size={13} />
              Edit
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onHistory}>
              <History size={13} />
              History
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onDuplicate}>
              <Copy size={13} />
              Duplicate
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onDelete}>
              <Trash2 size={13} />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {expanded ? (
        <div className="comp-bash-run-card__body border-t border-border/40 px-2.5 pb-2.5 pt-2">
          <LogPane
            segments={run?.segments ?? []}
            running={running}
            emptyText="Run this script to see its output here."
          />
          {run ? (
            <div className="comp-bash-run-card__meta mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-0.5 opacity-70">
              <span className="comp-bash-run-card__meta-cwd truncate">
                <code>{run.cwd || script.folder || "project folder"}</code>
              </span>
              {run.finishedAt ? (
                <span className="comp-bash-run-card__meta-duration">
                  {formatDuration(run.startedAt, run.finishedAt)}
                </span>
              ) : null}
              {run.exitCode != null ? (
                <span className="comp-bash-run-card__meta-exit">exit {run.exitCode}</span>
              ) : null}
              <button
                type="button"
                onClick={onHistory}
                className="comp-bash-run-card__meta-history ml-auto flex items-center gap-1 hover:opacity-100"
              >
                <History size={11} />
                History
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
