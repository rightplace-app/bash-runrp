// applets/bash-run/src/mount.tsx
//
// Bundle entry. `defineApplet` builds the ctx in both tiers and wraps
// ConfirmProvider + ToastProvider for us.
//
// useBootstrap: true — the host's bootstrapAppletMethods() owns method
// registration and lifecycle subscription; a visible mount only binds
// entities/events for component code and renders React.
//
// `methods` is deliberately EMPTY here, and `./methods/index.js` is not
// imported. Every method is `runIn: "backend"`, so the sidecar registers
// them from `index.node.ts` — and `methods/runner.ts` imports
// `node:child_process` / `node:fs`, which the browser build cannot
// resolve (rollup: `"existsSync" is not exported by
// __vite-browser-external`). Importing the barrel here would drag the
// whole process engine into the webview bundle to no purpose.
//
// Page code reaches the methods through the `ctx.methods[...]` proxy,
// which dispatches against the host registry, not against this array.

import { createElement } from "react";
import { defineApplet } from "@rightplace/applet-sdk/v2";

import App from "./App.js";
import { registerLifecycle } from "./lifecycle.js";
import * as appletEntities from "./entities/index.js";
import * as appletEvents from "./events.js";

const APPLET_ID = "@rightplace/bash-run";
const BUNDLE_ID = "rightplace-core-applets";

export const { mount, registerMethods } = defineApplet({
  id: APPLET_ID,
  bundleId: BUNDLE_ID,
  useBootstrap: true,
  methods: [],
  entities: Object.values(appletEntities),
  events: Object.values(appletEvents),
  resourceTypes: ["bash_run"],
  lifecycle: (ctx) => registerLifecycle(ctx),
  render: ({ ctx, tabPath }) => {
    // Host-owned tabs render their own chrome.
    if (tabPath === "settings" || tabPath === "agent" || tabPath === "automate") {
      return null;
    }
    return createElement(App, { ctx });
  },
});
