// applets/bash-run/src/components/HelpHint.tsx
//
// Standard pattern: a small "?" beside a field label that reveals a hint
// on hover / focus. Reusable — drop `<HelpHint text="…" />` next to any
// label.
//
// The bubble is portalled to document.body and positioned `fixed` from
// the trigger's bounding rect, so it escapes any `overflow` scroll
// container (the editor modal's left column is `overflow-y-auto`, which
// would otherwise clip an absolutely-positioned tooltip). It flips above
// when there isn't room below.
//
// Themed via --popover tokens; default font size (rule #10); no hover
// transition (rule #12); opacity floor 0.7 (rule #11).

import { useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HelpCircle } from "lucide-react";

interface Props {
  /** The hint shown on hover / focus. Plain text; wraps at BUBBLE_WIDTH. */
  text: string;
  /** Accessible name for the trigger. Default "More information". */
  label?: string;
  /** Icon px. Default 13 — sits neatly beside a field label. */
  size?: number;
  className?: string;
}

const BUBBLE_WIDTH = 260;
const GAP = 6;
/** Below the trigger unless the viewport has less than this beneath it. */
const MIN_SPACE_BELOW = 96;
const EDGE = 8;

interface Pos {
  top: number;
  left: number;
  placement: "top" | "bottom";
}

export default function HelpHint({
  text,
  label = "More information",
  size = 13,
  className,
}: Props) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [pos, setPos] = useState<Pos | null>(null);

  const open = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - r.bottom;
    const placement: Pos["placement"] = spaceBelow >= MIN_SPACE_BELOW ? "bottom" : "top";
    const centerX = r.left + r.width / 2;
    const left = Math.max(
      EDGE,
      Math.min(centerX - BUBBLE_WIDTH / 2, window.innerWidth - BUBBLE_WIDTH - EDGE),
    );
    setPos({
      top: placement === "bottom" ? r.bottom + GAP : r.top - GAP,
      left,
      placement,
    });
  }, []);

  const close = useCallback(() => setPos(null), []);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        onMouseEnter={open}
        onMouseLeave={close}
        onFocus={open}
        onBlur={close}
        // A help affordance never submits or navigates.
        onClick={(e) => e.preventDefault()}
        className={`comp-help-hint__trigger inline-flex shrink-0 items-center justify-center rounded-full align-middle opacity-70 hover:opacity-100${
          className ? ` ${className}` : ""
        }`}
      >
        <HelpCircle size={size} aria-hidden />
      </button>

      {pos
        ? createPortal(
            <div
              role="tooltip"
              className="comp-help-hint__bubble pointer-events-none fixed z-[200] rounded-md border border-border bg-popover px-2.5 py-1.5 leading-snug text-popover-foreground shadow-md"
              style={{
                top: pos.top,
                left: pos.left,
                width: BUBBLE_WIDTH,
                transform: pos.placement === "top" ? "translateY(-100%)" : undefined,
              }}
            >
              {text}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
