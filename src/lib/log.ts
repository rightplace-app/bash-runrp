// applets/bash-run/src/lib/log.ts
//
// A run's log is stored as an ordered array of `[stream, text]` segments
// rather than a flat transcript, so the history modal can tint stderr
// exactly like the live view does. Flattening to plain text is one
// `map().join("")` — `getRun` returns both shapes, giving agents a
// greppable transcript and the UI its colours.
//
// Segments use numeric stream tags (`0` stdout, `1` stderr) to keep the
// JSON small; a chatty script can emit thousands of them.
//
// Pure — no ctx, no I/O. Shared by src/methods/** and the LogPane.

export const STDOUT = 0;
export const STDERR = 1;

export type StreamTag = typeof STDOUT | typeof STDERR;
export type LogSegment = [StreamTag, string];

/** Hard cap on stored log text. Beyond this the head is kept and the
 *  tail replaced with a notice — a runaway `yes` shouldn't grow the row
 *  without bound. */
export const MAX_LOG_CHARS = 512 * 1024;

export function streamTag(stream: "stdout" | "stderr"): StreamTag {
  return stream === "stderr" ? STDERR : STDOUT;
}

export function tagStream(tag: StreamTag): "stdout" | "stderr" {
  return tag === STDERR ? "stderr" : "stdout";
}

/**
 * Append `text` to `segments`, coalescing into the tail when it carries
 * the same stream. Mutates and returns `segments`.
 */
export function appendSegment(
  segments: LogSegment[],
  tag: StreamTag,
  text: string,
): LogSegment[] {
  if (text === "") return segments;
  const tail = segments[segments.length - 1];
  if (tail && tail[0] === tag) tail[1] += text;
  else segments.push([tag, text]);
  return segments;
}

/** Total character count across every segment. */
export function segmentsLength(segments: LogSegment[]): number {
  let n = 0;
  for (const [, t] of segments) n += t.length;
  return n;
}

/** Flat transcript, exactly as a terminal would have shown it. */
export function segmentsToText(segments: LogSegment[]): string {
  return segments.map(([, t]) => t).join("");
}

/**
 * Trim to `MAX_LOG_CHARS`, keeping the head (where the failure usually
 * announces itself) and appending a visible truncation notice.
 */
export function truncateSegments(
  segments: LogSegment[],
  max: number = MAX_LOG_CHARS,
): LogSegment[] {
  if (segmentsLength(segments) <= max) return segments;
  const out: LogSegment[] = [];
  let budget = max;
  for (const [tag, text] of segments) {
    if (budget <= 0) break;
    if (text.length <= budget) {
      out.push([tag, text]);
      budget -= text.length;
    } else {
      out.push([tag, text.slice(0, budget)]);
      budget = 0;
    }
  }
  out.push([STDERR, `\n[output truncated at ${max.toLocaleString()} characters]\n`]);
  return out;
}

export function parseSegments(json: string): LogSegment[] {
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is LogSegment =>
        Array.isArray(s) && s.length === 2 && typeof s[1] === "string",
    );
  } catch {
    return [];
  }
}

export function stringifySegments(segments: LogSegment[]): string {
  return JSON.stringify(segments);
}
