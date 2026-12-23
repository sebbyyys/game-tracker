import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, type Mutation } from "../../lib/api.ts";
import { toast } from "../../lib/undo.ts";
import type { Settings } from "../../lib/types.ts";
import { Fold } from "./Fold.tsx";
import { SettingsNav, newTabClick } from "./nav.ts";

/** What one settings section tells the page-level bar: is it changed, how to undo that, and the PUT body it contributes (or the sentence that explains what is wrong). */
export interface Slice {
  label: string;
  dirty: boolean;
  reset: () => void;
  patch: () => Partial<Settings> | string;
}

interface Ctx {
  slices: { current: Map<string, Slice> };
  setDirty: (id: string, dirty: boolean) => void;
  save: () => Promise<boolean>;
}
const SettingsFormCtx = createContext<Ctx | null>(null);

/**
 * The four tuning sections (goals, pick score, bands, platforms) all write the same settings document, so they share one
 * unsaved-changes bar: a single PUT carries every changed slice. Independent APIs (tags, backups, imports, Steam) keep their own actions.
 */
export function SettingsForm({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const slices = useRef(new Map<string, Slice>());
  const [dirtyIds, setDirtyIds] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setDirty = useCallback((id: string, dirty: boolean) => {
    setDirtyIds((prev) => {
      if (prev.has(id) === dirty) return prev;
      const n = new Set(prev);
      if (dirty) n.add(id);
      else n.delete(id);
      return n;
    });
  }, []);

  const save = useCallback(async () => {
    const patch: Partial<Settings> = {};
    for (const id of dirtyIds) {
      const r = slices.current.get(id)?.patch();
      if (typeof r === "string") {
        setError(r);
        return false;
      }
      if (r) Object.assign(patch, r, r.prices && patch.prices ? { prices: { ...patch.prices, ...r.prices } } : null);
    }
    setBusy(true);
    setError(null);
    try {
      const m = await api<Mutation<Settings>>("/api/settings", { method: "PUT", json: patch });
      await qc.invalidateQueries({ queryKey: ["data"] });
      toast("Saved settings.", { activityId: m.activityId });
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }, [dirtyIds, qc]);

  const discard = () => {
    for (const id of dirtyIds) slices.current.get(id)?.reset();
    setError(null);
  };

  useEffect(() => {
    if (dirtyIds.size === 0) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [dirtyIds.size]);

  const ctx = useMemo(() => ({ slices, setDirty, save }), [setDirty, save]);
  const names = [...dirtyIds].map((id) => slices.current.get(id)?.label).filter(Boolean);
  return (
    <SettingsFormCtx.Provider value={ctx}>
      {children}
      {dirtyIds.size > 0 ? (
        <div className="st-bar" role="region" aria-label="Unsaved changes">
          <div className="st-bar-in">
            <div className="st-bar-msg">
              <b>Unsaved changes</b>
              <span>{error ?? names.join(", ")}</span>
            </div>
            {error ? <span className="sr-only" role="alert">{error}</span> : null}
            <button type="button" className="btn ghost" onClick={discard} disabled={busy}>
              Discard
            </button>
            <button type="button" className="btn primary" onClick={() => void save()} disabled={busy}>
              {busy ? "Saving…" : "Save changes"}
            </button>
          </div>
        </div>
      ) : null}
    </SettingsFormCtx.Provider>
  );
}

/** Register a section's draft with the page-level bar. Call once per render with the current state. */
export function useSettingsSlice(id: string, slice: Slice) {
  const ctx = useContext(SettingsFormCtx);
  if (!ctx) throw new Error("useSettingsSlice needs <SettingsForm>");
  ctx.slices.current.set(id, slice);
  const { setDirty, slices } = ctx;
  useEffect(() => setDirty(id, slice.dirty), [id, slice.dirty, setDirty]);
  useEffect(
    () => () => {
      slices.current.delete(id);
      setDirty(id, false);
    },
    [id, slices, setDirty],
  );
  return { save: ctx.save };
}

/** A settings section: anchor id for the in-page nav, title, one-line help. */
/** `fold` puts a long section behind its title, with a short status. */
export function Section({ id, title, help, fold, children }: { id: string; title: string; help?: ReactNode; fold?: { status?: ReactNode; dirty?: boolean }; children: ReactNode }) {
  return (
    <section id={id} className="pn st-sec" aria-labelledby={`${id}-h`} data-sec={id}>
      {fold ? (
        <Fold title={<h2 id={`${id}-h`}>{title}</h2>} status={fold.status} dirty={fold.dirty} openOnLink>
          {help ? <p className="st-fold-help">{help}</p> : null}
          {children}
        </Fold>
      ) : (
        <>
          <div className="st-head">
            <h2 id={`${id}-h`}>{title}</h2>
            {help ? <p>{help}</p> : null}
          </div>
          {children}
        </>
      )}
    </section>
  );
}

/** A link to another settings section. It scrolls in place, so it works under a <base href> (the demo) too. */
export function SectionLink({ to, children }: { to: string; children: ReactNode }) {
  const go = useContext(SettingsNav);
  return (
    <a
      className="st-link"
      href={`#${to}`}
      onClick={(e) => {
        if (newTabClick(e)) return;
        e.preventDefault();
        go?.(to);
      }}
    >
      {children}
    </a>
  );
}

/** One labelled row inside a section: what it is and what it does on the left, the control on the right. */
export function SRow({ title, help, children }: { title: string; help?: ReactNode; children: ReactNode }) {
  return (
    <div className="st-srow">
      <div className="st-srow-t">
        <h3>{title}</h3>
        {help ? <p>{help}</p> : null}
      </div>
      <div className="st-srow-c">{children}</div>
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
