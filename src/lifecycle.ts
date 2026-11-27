// applets/bash-run/src/lifecycle.ts
//
// On `resource-created` for a `bash_run` resource, migrate the new
// resource's `bash.db` so it is schema-ready before the page mounts.
// Dedupes through the migrations ledger, so it is safe alongside the
// explicit `initResource` call the add form makes.
//
// `onResourceDelete` is a no-op: the host removes the resource folder and
// FK `ON DELETE CASCADE` clears scripts → vars → runs.

import type { AppletCtx } from "@rightplace/applet-sdk/v2";

import { DB_FILENAME, SCHEMA_MIGRATIONS } from "./lib/schema.js";

interface ProjectDbLike {
  migrate(
    migrations: { id: string; sql: string }[],
    opts?: { resourceId?: string; filename?: string },
  ): Promise<unknown>;
}

function pickMigrator(ctx: AppletCtx): ProjectDbLike {
  const sdk = ctx.sdk as Record<string, unknown>;
  const projectDb = sdk.projectDb as ProjectDbLike | undefined;
  if (projectDb && typeof projectDb.migrate === "function") return projectDb;
  return ctx.sdk.db as unknown as ProjectDbLike;
}

export async function registerLifecycle(ctx: AppletCtx): Promise<void> {
  const lifecycle = ctx.sdk.lifecycle;
  if (!lifecycle) return;
  await lifecycle.onResourceCreate(async (evt) => {
    await pickMigrator(ctx).migrate(SCHEMA_MIGRATIONS, {
      resourceId: evt.resourceId,
      filename: DB_FILENAME,
    });
    await ctx.events.emit("activity.log", {
      title: "Bash Run resource initialized",
      severity: "info",
      resourceId: evt.resourceId,
    });
  });
}
