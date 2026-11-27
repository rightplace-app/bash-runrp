// applets/bash-run/src/components/StatusGlyph.tsx
//
// The one place run status turns into an icon. The spinner treatment
// (Loader2 + animate-spin at 0.5s + blue) is lifted verbatim from the
// stage applet's in-progress task icon, so the two applets read as one
// system — the user explicitly asked for "the same one as in the stage".

import { Ban, CheckCircle2, Circle, Loader2, XCircle, type LucideIcon } from "lucide-react";

import type { RunStatusValue } from "../lib/run-status.js";

export type GlyphStatus = RunStatusValue | "idle";

interface Spec {
  Icon: LucideIcon;
  className: string;
  label: string;
}

const SPECS: Record<GlyphStatus, Spec> = {
  idle: { Icon: Circle, className: "text-foreground/70", label: "Not run yet" },
  running: {
    Icon: Loader2,
    className: "text-blue-500 animate-spin [animation-duration:0.5s]",
    label: "Running",
  },
  success: { Icon: CheckCircle2, className: "text-emerald-500", label: "Succeeded" },
  failed: { Icon: XCircle, className: "text-red-500", label: "Failed" },
  cancelled: { Icon: Ban, className: "text-foreground/70", label: "Cancelled" },
  interrupted: {
    Icon: Ban,
    className: "text-amber-500",
    label: "Interrupted by a restart",
  },
};

interface Props {
  status: GlyphStatus;
  size?: number;
  className?: string;
}

export default function StatusGlyph({ status, size = 14, className }: Props) {
  const spec = SPECS[status] ?? SPECS.idle;
  const { Icon } = spec;
  // The label lives on a wrapping span rather than the <svg>: lucide's
  // props type doesn't carry `title`, and a span is where screen readers
  // expect the accessible name anyway.
  return (
    <span
      role="img"
      aria-label={spec.label}
      title={spec.label}
      className={`comp-bash-run-status comp-bash-run-status--${status} inline-flex${
        className ? ` ${className}` : ""
      }`}
    >
      <Icon size={size} aria-hidden className={spec.className} />
    </span>
  );
}

export function statusLabel(status: GlyphStatus): string {
  return (SPECS[status] ?? SPECS.idle).label;
}
