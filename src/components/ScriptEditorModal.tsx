// applets/bash-run/src/components/ScriptEditorModal.tsx
//
// Add / edit a script. Two columns: the narrow left holds identity,
// working directory, and the custom-value repeater; the wide right is
// the Monaco shell editor.
//
// Monaco is host-provided (`monaco-editor` → `@rp/external/monaco-editor`
// in the build preset's DEFAULT_EXTERNAL_PATHS), so importing it here
// costs the bundle nothing.

import { useEffect, useMemo, useState } from "react";
import { Button, Input, Modal, Textarea } from "@rightplace/ui";
import { FolderOpen, Loader2 } from "lucide-react";
import MonacoEditor from "@shared/code/MonacoEditor";
import { hostFolderDialog } from "@rightplace/applet-host-compat/host-invoke";

import VariableRepeater, { type VarDraft } from "./VariableRepeater.js";
import HelpHint from "./HelpHint.js";
import { useIsDark } from "../hooks/use-is-dark.js";

export interface ScriptDraft {
  id?: string;
  name: string;
  description: string;
  folder: string;
  body: string;
  vars: VarDraft[];
}

const EMPTY: ScriptDraft = {
  name: "",
  description: "",
  folder: "",
  body: "#!/usr/bin/env bash\nset -euo pipefail\n\necho \"hello {{name}}\"\n",
  vars: [{ name: "name", default_value: "world" }],
};

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

interface Props {
  open: boolean;
  /** Omit to create; pass a draft to edit. */
  initial?: ScriptDraft | null;
  onClose: () => void;
  onSubmit: (draft: ScriptDraft) => Promise<void>;
}

export default function ScriptEditorModal({ open, initial, onClose, onSubmit }: Props) {
  const isDark = useIsDark();
  const [draft, setDraft] = useState<ScriptDraft>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraft(initial ? { ...initial, vars: initial.vars.map((v) => ({ ...v })) } : EMPTY);
    setError(null);
    setSaving(false);
  }, [open, initial]);

  const varsProblem = useMemo(() => {
    const names = draft.vars.map((v) => v.name);
    if (names.some((n) => n.trim() === "")) return "Every custom value needs a name.";
    if (names.some((n) => !NAME_RE.test(n))) return "A custom value name is invalid.";
    if (new Set(names).size !== names.length) return "Custom value names must be unique.";
    return null;
  }, [draft.vars]);

  const canSubmit = draft.name.trim().length > 0 && !varsProblem && !saving;

  async function pickFolder() {
    try {
      const picked = await hostFolderDialog({ title: "Choose a working directory" });
      if (typeof picked === "string") setDraft((d) => ({ ...d, folder: picked }));
    } catch {
      // Applet Browser Mode has no folder picker — typing a path still works.
      setError("Folder picker is unavailable here. Type a path instead.");
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    try {
      await onSubmit({ ...draft, name: draft.name.trim() });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} maxWidth={1040}>
      <form onSubmit={submit} className="comp-bash-run-editor-modal">
        <Modal.Header>{initial ? `Edit "${initial.name}"` : "New bash script"}</Modal.Header>

        <Modal.Body className="comp-bash-run-editor-modal__body flex gap-5 space-y-0">
          <div className="comp-bash-run-editor-modal__left flex w-[340px] shrink-0 flex-col gap-3 overflow-y-auto pr-1" style={{ maxHeight: "62vh" }}>
            <div className="comp-bash-run-editor-modal__field">
              <label className="comp-bash-run-editor-modal__label mb-1 block font-medium opacity-70">
                Title
              </label>
              <Input
                value={draft.name}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                placeholder="Deploy staging"
              />
            </div>

            <div className="comp-bash-run-editor-modal__field">
              <label className="comp-bash-run-editor-modal__label mb-1 block font-medium opacity-70">
                Description
              </label>
              <Textarea
                value={draft.description}
                onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
                placeholder="What does this script do?"
                rows={3}
              />
            </div>

            <div className="comp-bash-run-editor-modal__field">
              <label className="comp-bash-run-editor-modal__label mb-1 flex items-center gap-1 font-medium opacity-70">
                Run in folder
                <HelpHint text="Leave empty to run in the project folder. A relative path resolves under it; an absolute path is used as-is." />
              </label>
              <div className="comp-bash-run-editor-modal__folder flex items-center gap-1.5">
                <Input
                  value={draft.folder}
                  onChange={(e) => setDraft((d) => ({ ...d, folder: e.target.value }))}
                  placeholder="Project folder"
                  className="flex-1"
                />
                <button
                  type="button"
                  onClick={pickFolder}
                  aria-label="Choose folder"
                  title="Choose folder"
                  className="comp-bash-run-editor-modal__folder-pick rounded-md border border-border p-2 opacity-70 hover:opacity-100 hover:bg-foreground/[0.06]"
                >
                  <FolderOpen size={14} />
                </button>
              </div>
            </div>

            <VariableRepeater
              vars={draft.vars}
              body={draft.body}
              onChange={(vars) => setDraft((d) => ({ ...d, vars }))}
            />
          </div>

          <div className="comp-bash-run-editor-modal__right flex min-w-0 flex-1 flex-col">
            <label className="comp-bash-run-editor-modal__label mb-1 block font-medium opacity-70">
              Script
            </label>
            <div
              className="comp-bash-run-editor-modal__editor overflow-hidden rounded-md border border-border"
              style={{ height: "62vh" }}
            >
              <MonacoEditor
                value={draft.body}
                onChange={(body) => setDraft((d) => ({ ...d, body }))}
                language="shell"
                theme={isDark ? "vs-dark" : "vs"}
                minimap={false}
                lineNumbers="on"
                wordWrap="on"
                tabSize={2}
              />
            </div>
          </div>
        </Modal.Body>

        {varsProblem || error ? (
          <div className="comp-bash-run-editor-modal__error px-5 pb-1 text-red-500">
            {error ?? varsProblem}
          </div>
        ) : null}

        <Modal.Footer>
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={onClose}
            className="flex-1"
          >
            Cancel
          </Button>
          <Button type="submit" size="lg" disabled={!canSubmit} className="flex-1">
            {saving ? <Loader2 size={14} className="animate-spin" /> : null}
            {initial ? "Save changes" : "Create script"}
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}
