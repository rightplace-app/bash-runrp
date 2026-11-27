// applets/bash-run/src/App.tsx
//
// Applet shell: installs the `defineAppletState` slot (one row keyed
// `bashRun:<resourceId>`, cascade-deleted with the resource) and gates
// the page on hydration so the accordion doesn't flash collapsed.

import type { AppletCtx } from "@rightplace/applet-sdk/v2";

import BashRunPage from "./pages/BashRunPage.js";
import { useBashRunAppletState } from "./state/use-bash-run-applet-state.js";

interface Props {
  ctx: AppletCtx;
}

export default function App({ ctx }: Props) {
  const resourceKey = ctx.resourceId ?? "_";
  const { state, hydrated } = useBashRunAppletState(ctx, `bashRun:${resourceKey}`);

  if (!hydrated) return null;

  return (
    <state.Provider>
      <BashRunPage ctx={ctx} />
    </state.Provider>
  );
}
