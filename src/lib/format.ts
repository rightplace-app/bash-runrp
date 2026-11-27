// applets/bash-run/src/lib/format.ts
//
// Presentation helpers shared by the card, the log pane, and the history
// modal. Frontend-only — never imported by src/methods/**.

/** `1.2s` / `4m 07s` / `1h 02m`. `null` while a run is still going. */
export function formatDuration(startedAt: number, finishedAt: number | null): string {
  if (finishedAt == null) return "";
  const ms = Math.max(0, finishedAt - startedAt);
  if (ms < 1000) return `${ms}ms`;
  const secs = ms / 1000;
  if (secs < 60) return `${secs.toFixed(1)}s`;
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  if (m < 60) return `${m}m ${String(s).padStart(2, "0")}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${String(m % 60).padStart(2, "0")}m`;
}

/** Coarse "3 minutes ago" style stamp for history rows. */
export function formatRelative(ts: number, now: number = Date.now()): string {
  const secs = Math.max(0, Math.round((now - ts) / 1000));
  if (secs < 45) return "just now";
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
}

/** Full timestamp for the history detail metadata block. */
export function formatStamp(ts: number | null): string {
  if (ts == null) return "—";
  return new Date(ts).toLocaleString();
}

/** Compact `~/srv/app` display for a long absolute path. */
export function shortenPath(abs: string, home?: string): string {
  if (!abs) return "";
  if (home && abs.startsWith(home)) return `~${abs.slice(home.length)}`;
  return abs;
}
