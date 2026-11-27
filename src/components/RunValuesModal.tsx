// applets/bash-run/src/components/RunValuesModal.tsx
//
// Opens on Run when the script declares at least one variable. Fields are
// seeded from the saved override, falling back to the default. Submitting
// saves the values (so the next run starts from them) and then runs.
//
// "Modified" here means *differs from the default*, not *changed since
// the modal opened* — that is the distinction the user cares about, and
// it is what makes the per-row Reset meaningful.

import { useEffect, useMemo, useState } from "react";
import { Button, Input, Modal } from "@rightplace/ui";
import { Loader2, RotateCcw } from "lucide-react";

export interface VarState {
  name: string;
  default_value: string;
  saved_value: string | null;
}

interface Props {
  open: boolean;
  scriptName: string;
  vars: VarState[];
  onClose: () => void;
  /** Persist + run. */
  onRun: (values: Record<string, string>) => Promise<void>;
}

function seed(vars: VarState[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const v of vars) out[v.name] = v.saved_value ?? v.default_value;
  return out;
}

export default function RunValuesModal({
  open,
  scriptName,
  vars,
  onClose,
  onRun,
}: Props) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setValues(seed(vars));
    setError(null);
    setBusy(false);
  }, [open, vars]);

  const defaults = useMemo(() => {
    const out: Record<string, string> = {};
    for (const v of vars) out[v.name] = v.default_value;
    return out;
  }, [vars]);

  const anyModified = vars.some((v) => values[v.name] !== defaults[v.name]);

  function resetOne(name: string) {
    setValues((prev) => ({ ...prev, [name]: defaults[name] ?? "" }));
  }

  function resetAll() {
    setValues({ ...defaults });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onRun(values);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} maxWidth={520}>
      <form onSubmit={submit} className="comp-bash-run-values-modal">
        <Modal.Header>Run &quot;{scriptName}&quot;</Modal.Header>

        <Modal.Body>
          <p className="comp-bash-run-values-modal__intro opacity-70">
            These values are spliced into the script wherever it references them. They
            are remembered for next time; the defaults stay untouched.
          </p>

          <ul className="comp-bash-run-values-modal__list flex flex-col gap-2.5">
            {vars.map((v) => {
              const modified = values[v.name] !== v.default_value;
              return (
                <li key={v.name} className="comp-bash-run-values-modal__row">
                  <div className="comp-bash-run-values-modal__row-header mb-1 flex items-center justify-between">
                    <label
                      htmlFor={`bash-run-var-${v.name}`}
                      className="comp-bash-run-values-modal__name flex items-center gap-1.5 font-medium"
                    >
                      <code>{`{{${v.name}}}`}</code>
                      {modified ? (
                        <span
                          title={`Default: ${v.default_value || "(empty)"}`}
                          aria-label="Modified from default"
                          className="comp-bash-run-values-modal__dot inline-block h-1.5 w-1.5 rounded-full bg-blue-500"
                        />
                      ) : null}
                    </label>
                    {modified ? (
                      <button
                        type="button"
                        onClick={() => resetOne(v.name)}
                        className="comp-bash-run-values-modal__reset flex items-center gap-1 rounded px-1.5 py-0.5 opacity-70 hover:opacity-100 hover:bg-foreground/[0.06]"
                      >
                        <RotateCcw size={11} />
                        Reset
                      </button>
                    ) : null}
                  </div>
                  <Input
                    id={`bash-run-var-${v.name}`}
                    value={values[v.name] ?? ""}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, [v.name]: e.target.value }))
                    }
                    placeholder={v.default_value || "(empty)"}
                  />
                </li>
              );
            })}
          </ul>

          {anyModified ? (
            <button
              type="button"
              onClick={resetAll}
              className="comp-bash-run-values-modal__reset-all flex items-center gap-1 opacity-70 hover:opacity-100"
            >
              <RotateCcw size={11} />
              Reset all to defaults
            </button>
          ) : null}

          {error ? (
            <p className="comp-bash-run-values-modal__error text-red-500">{error}</p>
          ) : null}
        </Modal.Body>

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
          <Button type="submit" size="lg" disabled={busy} className="flex-1">
            {busy ? <Loader2 size={14} className="animate-spin" /> : null}
            Run
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}
