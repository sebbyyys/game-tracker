import { Copy, Download, KeyRound, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api } from "../../lib/api.ts";
import { toast } from "../../lib/undo.ts";
import type { Profile } from "../../lib/types.ts";
import { QrCode } from "../QrCode.tsx";
import { Button } from "../ui.tsx";
import { SRow } from "./common.tsx";

type Phase = { k: "idle" } | { k: "setup"; secret: string; uri: string } | { k: "codes"; codes: string[] } | { k: "regen" } | { k: "off" };

/** Two-step sign-in (an authenticator app's 6-digit code after the password), with ten single-use recovery codes. */
export function TwoStepRow({ p, onDone }: { p: Profile; onDone: () => Promise<void> }) {
  const [phase, setPhase] = useState<Phase>({ k: "idle" });
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reset = () => {
    setPhase({ k: "idle" });
    setCode("");
    setPw("");
    setError(null);
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const begin = () =>
    run(async () => {
      const r = await api<{ secret: string; uri: string }>("/api/profile/totp/setup", { method: "POST" });
      setCode("");
      setPhase({ k: "setup", ...r });
    });
  const enable = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const r = await api<{ recoveryCodes: string[] }>("/api/profile/totp/enable", { method: "POST", json: { code } });
      setCode("");
      setPhase({ k: "codes", codes: r.recoveryCodes });
      await onDone();
    });
  };
  const regen = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const r = await api<{ recoveryCodes: string[] }>("/api/profile/totp/recovery-codes", { method: "POST", json: { code } });
      setCode("");
      setPhase({ k: "codes", codes: r.recoveryCodes });
      await onDone();
    });
  };
  const turnOff = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api("/api/profile/totp/disable", { method: "POST", json: { currentPassword: pw, code } });
      reset();
      await onDone();
      toast("Turned off two-step sign-in.");
    });
  };

  const help = p.totpEnabled
    ? `On. You'll be asked for a code from your authenticator app after your password. ${p.recoveryCodesLeft} recovery ${p.recoveryCodesLeft === 1 ? "code" : "codes"} left.`
    : "Ask for a 6-digit code from an authenticator app after your password. Optional.";

  return (
    <SRow title="Two-step sign-in" help={help}>
      <div className="ts">
        {phase.k === "idle" ? (
          p.totpEnabled ? (
            <div className="ts-btns">
              <span className="ts-on"><ShieldCheck size={16} aria-hidden />On</span>
              <Button onClick={() => { setError(null); setPhase({ k: "regen" }); }}>New recovery codes</Button>
              <Button onClick={() => { setError(null); setPhase({ k: "off" }); }}>Turn off</Button>
            </div>
          ) : (
            <Button icon={KeyRound} variant="primary" disabled={busy} onClick={() => void begin()}>Set up</Button>
          )
        ) : null}

        {phase.k === "setup" ? (
          <form className="ts-setup" onSubmit={enable}>
            <p className="muted">Scan this with an authenticator app (1Password, Aegis, Google Authenticator, Authy…), then enter the 6-digit code it shows.</p>
            <QrCode text={phase.uri} label="QR code for your authenticator app" />
            <p className="ts-secret">Can't scan? Enter this key: <code>{phase.secret.replace(/(.{4})/g, "$1 ").trim()}</code></p>
            <CodeInput value={code} onChange={setCode} />
            <div className="ts-btns">
              <Button type="submit" variant="primary" disabled={busy || code.replace(/\s/g, "").length < 6}>Turn on</Button>
              <Button onClick={reset}>Cancel</Button>
            </div>
          </form>
        ) : null}

        {phase.k === "codes" ? (
          <div className="ts-setup">
            <p className="muted">Two-step sign-in is on. Keep these recovery codes somewhere safe: each works once if you lose your phone. They won't be shown again.</p>
            <ul className="ts-codes" aria-label="Recovery codes">
              {phase.codes.map((c) => <li key={c}><code>{c}</code></li>)}
            </ul>
            <div className="ts-btns">
              <Button icon={Copy} onClick={() => void navigator.clipboard.writeText(phase.codes.join("\n")).then(() => toast("Copied the recovery codes."))}>Copy</Button>
              <Button icon={Download} onClick={() => download(phase.codes)}>Download</Button>
              <Button variant="primary" onClick={reset}>I've saved them</Button>
            </div>
          </div>
        ) : null}

        {phase.k === "regen" ? (
          <form className="ts-setup" onSubmit={regen}>
            <p className="muted">Enter a current code from your app. The old recovery codes stop working.</p>
            <CodeInput value={code} onChange={setCode} />
            <div className="ts-btns">
              <Button type="submit" variant="primary" disabled={busy || code.replace(/\s/g, "").length < 6}>Make new codes</Button>
              <Button onClick={reset}>Cancel</Button>
            </div>
          </form>
        ) : null}

        {phase.k === "off" ? (
          <form className="ts-setup" onSubmit={turnOff}>
            <p className="muted">Enter your password and a current code (or a recovery code).</p>
            <input className="inp" type="password" aria-label="Current password" placeholder="Current password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
            <CodeInput value={code} onChange={setCode} recovery />
            <div className="ts-btns">
              <Button type="submit" variant="primary" disabled={busy || !pw || !code.trim()}>Turn off</Button>
              <Button onClick={reset}>Cancel</Button>
            </div>
          </form>
        ) : null}
        {error ? <span className="pf-err" role="alert">{error}</span> : null}
      </div>
    </SRow>
  );
}

function CodeInput({ value, onChange, recovery }: { value: string; onChange: (v: string) => void; recovery?: boolean }) {
  return (
    <input className="inp ts-code" aria-label={recovery ? "Code or recovery code" : "6-digit code"} placeholder={recovery ? "Code or recovery code" : "6-digit code"} inputMode={recovery ? "text" : "numeric"} autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} maxLength={recovery ? 20 : 7} value={value} onChange={(e) => onChange(e.target.value)} />
  );
}

function download(codes: string[]) {
  const blob = new Blob([`Game Tracker recovery codes\nEach code works once.\n\n${codes.join("\n")}\n`], { type: "text/plain" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "game-tracker-recovery-codes.txt";
  a.click();
  URL.revokeObjectURL(a.href);
}
