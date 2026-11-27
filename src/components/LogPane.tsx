// applets/bash-run/src/components/LogPane.tsx
//
// Console surface. Terminal in *character* — recessed slab, tight
// leading, tinted stderr, wrapping instead of horizontal scroll — but it
// uses the app's own tokens and default font so it blends into the theme
// rather than pasting a black rectangle into a light UI.
//
// No `font-mono` (CLAUDE.md rule #13). Monaco in the editor modal keeps
// its own font, but that's the editor's internal setting, not a class.
//
// Tailing behaviour: sticks to the bottom while output arrives, and stops
// the instant the user scrolls away — with a "Jump to latest" affordance
// to re-engage. Fighting a user's scroll is the cardinal sin of log views.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown } from "lucide-react";

import { STDERR, type LogSegment } from "../lib/log.js";

/** Distance from the bottom (px) still counted as "at the bottom". */
const STICK_THRESHOLD = 24;

interface Props {
  segments: LogSegment[];
  /** Drives the trailing cursor block. */
  running?: boolean;
  emptyText?: string;
  className?: string;
  /** Tailwind height utility for the scroll box. */
  heightClassName?: string;
}

export default function LogPane({
  segments,
  running = false,
  emptyText = "No output yet.",
  className,
  heightClassName = "h-64",
}: Props) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [stuck, setStuck] = useState(true);

  const atBottom = useCallback((el: HTMLElement) => {
    return el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_THRESHOLD;
  }, []);

  const onScroll = useCallback(() => {
    const el = boxRef.current;
    if (el) setStuck(atBottom(el));
  }, [atBottom]);

  // Layout effect, not effect: scroll before paint so a fast run doesn't
  // show a frame of the pre-append scroll position.
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el || !stuck) return;
    el.scrollTop = el.scrollHeight;
  }, [segments, stuck]);

  // A run starting always re-engages the tail — the user just asked for
  // this output, so they want to see it.
  useEffect(() => {
    if (running) setStuck(true);
  }, [running]);

  const jump = useCallback(() => {
    const el = boxRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    setStuck(true);
  }, []);

  const empty = segments.length === 0;

  return (
    <div className={`comp-bash-run-log relative${className ? ` ${className}` : ""}`}>
      <div
        ref={boxRef}
        onScroll={onScroll}
        className={`comp-bash-run-log__scroll ${heightClassName} overflow-y-auto overflow-x-hidden rounded-md border border-border bg-foreground/[0.04] px-3 py-2 leading-[1.45]`}
      >
        {empty ? (
          <div className="comp-bash-run-log__empty opacity-70">
            {running ? "Waiting for output…" : emptyText}
          </div>
        ) : (
          <div className="comp-bash-run-log__body whitespace-pre-wrap break-all">
            {segments.map(([tag, text], i) => (
              <span
                key={i}
                className={
                  tag === STDERR
                    ? "comp-bash-run-log__seg comp-bash-run-log__seg--stderr text-red-400"
                    : "comp-bash-run-log__seg comp-bash-run-log__seg--stdout"
                }
              >
                {text}
              </span>
            ))}
            {running ? (
              <span
                aria-hidden
                className="comp-bash-run-log__cursor ml-0.5 inline-block h-[1em] w-[0.5em] translate-y-[0.15em] bg-foreground/70"
              />
            ) : null}
          </div>
        )}
      </div>

      {!stuck && !empty ? (
        <button
          type="button"
          onClick={jump}
          className="comp-bash-run-log__jump absolute bottom-3 right-3 flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-1 shadow-sm opacity-90 hover:opacity-100"
        >
          <ArrowDown size={12} />
          Jump to latest
        </button>
      ) : null}
    </div>
  );
}
