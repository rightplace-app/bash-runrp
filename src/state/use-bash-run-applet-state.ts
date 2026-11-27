// applets/bash-run/src/state/use-bash-run-applet-state.ts
//
// One `defineAppletState` slot per mount: build once (stateRef-guarded),
// hydrate on mount, dispose on unmount.
//
// `hydrated` is returned rather than kept private because the page must
// not render before it flips — the atoms would paint their defaults (all
// cards collapsed) and then snap to the persisted set a tick later.

import { useEffect, useRef, useState } from "react";
import {
  createAppletStore,
  createCtxStorage,
  defineAppletState,
  type AppletCtx,
  type AppletStateApi,
} from "@rightplace/applet-sdk/v2";

import { cardRunIdAtom, expandedScriptIdsAtom } from "./atoms.js";

export interface BashRunState {
  state: AppletStateApi;
  hydrated: boolean;
}

export function useBashRunAppletState(ctx: AppletCtx, key: string): BashRunState {
  const stateRef = useRef<AppletStateApi | null>(null);
  if (stateRef.current == null) {
    const store = ctx.appletStore ?? createAppletStore();
    stateRef.current = defineAppletState({
      store,
      storage: createCtxStorage(ctx, {}),
      key,
      atoms: {
        expandedScriptIds: expandedScriptIdsAtom,
        cardRunId: cardRunIdAtom,
      },
      debounceMs: 2000,
    });
  }
  const state = stateRef.current;
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let alive = true;
    void Promise.resolve(state.hydrate())
      .catch(() => {
        // A hydrate failure must not strand the page on a blank screen —
        // fall through to the atoms' defaults.
      })
      .finally(() => {
        if (alive) setHydrated(true);
      });
    return () => {
      alive = false;
      void state.dispose();
    };
  }, [state]);

  return { state, hydrated };
}
