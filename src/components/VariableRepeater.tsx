// applets/bash-run/src/components/VariableRepeater.tsx
//
// The custom-value rows in the editor modal's left column: each is a
// variable name plus the default value `{{name}}` resolves to.
//
// The repeater watches the script body. Placeholders with no row get a
// one-click "add" chip; rows the body no longer references are flagged as
// unused but never removed automatically — the user may be mid-edit, and
// silently deleting their default value would be hostile.

import { useMemo } from "react";
import { Input, Button } from "@rightplace/ui";
import { Plus, Trash2, TriangleAlert } from "lucide-react";

import HelpHint from "./HelpHint.js";
import { parseVariables } from "../lib/template.js";

export interface VarDraft {
  name: string;
  default_value: string;
}

interface Props {
  vars: VarDraft[];
  onChange: (next: VarDraft[]) => void;
  /** Current editor contents — drives detection. */
  body: string;
}

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export default function VariableRepeater({ vars, onChange, body }: Props) {
  const referenced = useMemo(() => parseVariables(body), [body]);

  const declared = useMemo(() => new Set(vars.map((v) => v.name)), [vars]);
  const missing = useMemo(
    () => referenced.filter((n) => !declared.has(n)),
    [referenced, declared],
  );
  const referencedSet = useMemo(() => new Set(referenced), [referenced]);

  function setAt(i: number, patch: Partial<VarDraft>) {
    onChange(vars.map((v, idx) => (idx === i ? { ...v, ...patch } : v)));
  }

  function removeAt(i: number) {
    onChange(vars.filter((_, idx) => idx !== i));
  }

  function add(name = "") {
    onChange([...vars, { name, default_value: "" }]);
  }

  function addAllMissing() {
    onChange([...vars, ...missing.map((name) => ({ name, default_value: "" }))]);
  }

  return (
    <div className="comp-bash-run-vars">
      <div className="comp-bash-run-vars__header mb-1.5 flex items-center justify-between">
        <label className="comp-bash-run-vars__label flex items-center gap-1 font-medium opacity-70">
          Custom values
          <HelpHint text="Reference a value in the script as {{name}}. Its default fills in when you run; you can override it per run, and the override is remembered for next time without changing the default." />
        </label>
        <button
          type="button"
          onClick={() => add()}
          className="comp-bash-run-vars__add flex items-center gap-1 rounded px-1.5 py-0.5 opacity-70 hover:opacity-100 hover:bg-foreground/[0.06]"
        >
          <Plus size={12} />
          Add
        </button>
      </div>

      {vars.length === 0 ? (
        <p className="comp-bash-run-vars__empty rounded-md border border-dashed border-border px-2.5 py-2 opacity-70">
          Reference a value in the script as <code>{"{{name}}"}</code>, then add it here
          to give it a default.
        </p>
      ) : (
        <ul className="comp-bash-run-vars__list flex flex-col gap-1.5">
          {vars.map((v, i) => {
            const invalid = v.name !== "" && !NAME_RE.test(v.name);
            const duplicate =
              v.name !== "" && vars.findIndex((o) => o.name === v.name) !== i;
            const unused = v.name !== "" && !referencedSet.has(v.name);
            return (
              <li key={i} className="comp-bash-run-vars__row">
                <div className="comp-bash-run-vars__row-fields flex items-center gap-1.5">
                  <Input
                    value={v.name}
                    onChange={(e) => setAt(i, { name: e.target.value })}
                    placeholder="name"
                    aria-label="Variable name"
                    className="comp-bash-run-vars__name w-[38%]"
                  />
                  <Input
                    value={v.default_value}
                    onChange={(e) => setAt(i, { default_value: e.target.value })}
                    placeholder="default value"
                    aria-label="Default value"
                    className="comp-bash-run-vars__default flex-1"
                  />
                  <button
                    type="button"
                    onClick={() => removeAt(i)}
                    aria-label={`Remove ${v.name || "variable"}`}
                    className="comp-bash-run-vars__remove rounded p-1 opacity-70 hover:opacity-100 hover:bg-foreground/[0.06]"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
                {invalid || duplicate || unused ? (
                  <p className="comp-bash-run-vars__note mt-0.5 flex items-center gap-1 opacity-70">
                    <TriangleAlert size={11} />
                    {invalid
                      ? "Letters, digits, and underscores only; cannot start with a digit."
                      : duplicate
                        ? "Duplicate name."
                        : `Not referenced by the script — add {{${v.name}}} to use it.`}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {missing.length > 0 ? (
        <Button
          type="button"
          variant="outline"
          onClick={addAllMissing}
          className="comp-bash-run-vars__detect mt-2 w-full"
        >
          <Plus size={12} />
          Add {missing.length} detected {missing.length === 1 ? "value" : "values"}:{" "}
          {missing.slice(0, 3).join(", ")}
          {missing.length > 3 ? "…" : ""}
        </Button>
      ) : null}
    </div>
  );
}
