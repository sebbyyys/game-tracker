import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { api, type Mutation } from "../../lib/api.ts";
import { toast } from "../../lib/undo.ts";
import type { Settings } from "../../lib/types.ts";

/** Save a partial settings change; the server's validation sentence is shown inline, success gets an Undo toast. */
export function useSettingsSave() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (patch: Partial<Settings>, message: string) => {
    setBusy(true);
    setError(null);
    try {
      const m = await api<Mutation<Settings>>("/api/settings", { method: "PUT", json: patch });
      await qc.invalidateQueries({ queryKey: ["data"] });
      toast(message, { activityId: m.activityId });
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { save, busy, error, setError };
}

/** A settings section: anchor id for the in-page nav, title, one-line help. */
export function Section({ id, title, help, children }: { id: string; title: string; help?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="pn st-sec" aria-labelledby={`${id}-h`}>
      <div className="st-head">
        <h2 id={`${id}-h`}>{title}</h2>
        {help ? <p>{help}</p> : null}
      </div>
      {children}
    </section>
  );
}

export function SaveBar({ dirty, busy, error, onReset, label = "Save changes" }: { dirty: boolean; busy: boolean; error: string | null; onReset: () => void; label?: string }) {
  return (
    <div className="st-save">
      {error ? (
        <p className="st-err" role="alert">
          {error}
        </p>
      ) : null}
      <button type="button" className="btn ghost" onClick={onReset} disabled={!dirty || busy}>
        Reset
      </button>
      <button type="submit" className="btn primary" disabled={!dirty || busy}>
        {label}
      </button>
    </div>
  );
}

/** Parse a number field; NaN when blank or not a number. */
export const num = (s: string) => (s.trim() === "" ? NaN : Number(s));

export function NumField({ label, value, onChange, hint, id, step }: { label: string; value: string; onChange: (v: string) => void; hint?: string; id: string; step?: string }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} className="inp num" inputMode="decimal" step={step} value={value} onChange={(e) => onChange(e.target.value)} />
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export const fmtBytes = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
