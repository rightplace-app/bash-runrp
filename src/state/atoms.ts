// applets/bash-run/src/state/atoms.ts
//
// Module-scope jotai atoms persisted via `defineAppletState` (Pattern C)
// into a single `applet_state` row keyed `bashRun:<resourceId>`.
// Never localStorage (CLAUDE.md rule #14).
//
// Defined here rather than inline in a component so page and (future)
// widget panel resolve the *same* atom object out of the host's shared
// jotai store.

import { atom } from "jotai";

/** Ids of the accordion cards the user has open. */
export const expandedScriptIdsAtom = atom<string[]>([]);

/** Which run each card is showing — usually the latest, but a history
 *  row can pin the card to an older one. `null` = show the latest. */
export const cardRunIdAtom = atom<Record<string, string | null>>({});
