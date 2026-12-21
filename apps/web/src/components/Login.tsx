import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { BrandMark } from "./BrandMark.tsx";
import { api, BASE } from "../lib/api.ts";
import { keys, useAuthStatus } from "../lib/queries.ts";
import { Button } from "./ui.tsx";
import "../styles/profile.css";

const SSO_FAILED = "Sign-in failed. Try again or use your password.";

/** The single sign-on button: a plain link, because the provider's page takes over the whole window. */
function SsoButton({ label, primary }: { label: string; primary: boolean }) {
  return (
    <a className={`btn ${primary ? "primary" : ""} lg w-full mt-2`} href={`${BASE}/api/auth/oidc/login`}>
      {label}
    </a>
  );
}

export function Login() {
  const qc = useQueryClient();
  const status = useAuthStatus().data;
  const sso = status?.oidc ?? null;
  const passwordLogin = status?.passwordLogin !== false;
  /** The server sends us back with ?sso=failed when single sign-on was refused (the reason is in its log only). */
  const [ssoFailed] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("sso") === "failed");
  useEffect(() => {
    if (!ssoFailed) return;
    const u = new URL(window.location.href);
    u.searchParams.delete("sso");
    window.history.replaceState(null, "", u);
  }, [ssoFailed]);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Set once the password was right and the account asks for a code. */
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState(false);
  const done = async () => {
    await qc.invalidateQueries({ queryKey: keys.auth });
    await qc.invalidateQueries({ queryKey: ["data"] });
  };
  if (challenge) {
    return (
      <div className="login">
        <form
          className="pn"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              await api("/api/auth/login/code", { method: "POST", json: { challenge, code } });
              await done();
            } catch (err) {
              setError((err as Error).message);
              setCode("");
            } finally {
              setBusy(false);
            }
          }}
        >
          <BrandMark size={48} />
          <h1>Two-step sign-in</h1>
          <p>{recovery ? "Enter one of your recovery codes." : "Enter the 6-digit code from your authenticator app."}</p>
          <div className="field">
            <label htmlFor="otp">{recovery ? "Recovery code" : "Code"}</label>
            <input id="otp" className="inp ts-code" type="text" name="otp" inputMode={recovery ? "text" : "numeric"} autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} autoFocus maxLength={recovery ? 20 : 7} value={code} onChange={(e) => setCode(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby="otp-h" />
            <span id="otp-h" className="hint bad" role="alert">
              {error}
            </span>
          </div>
          <Button type="submit" variant="primary" size="lg" className="w-full mt-2" disabled={busy || !code.trim()}>
            {busy ? "Checking…" : "Sign in"}
          </Button>
          <p className="login-alt">
            <button type="button" onClick={() => { setRecovery(!recovery); setCode(""); setError(null); }}>{recovery ? "Use the app code instead" : "Use a recovery code"}</button>
            {" · "}
            <button type="button" onClick={() => { setChallenge(null); setCode(""); setPassword(""); setError(null); setRecovery(false); }}>Start over</button>
          </p>
        </form>
      </div>
    );
  }
  if (!passwordLogin) {
    return (
      <div className="login">
        <div className="pn">
          <BrandMark size={48} />
          <h1>Game Tracker</h1>
          <p>Sign in to continue.</p>
          {ssoFailed ? <span className="hint bad" role="alert">{SSO_FAILED}</span> : null}
          {sso ? <SsoButton label={sso.label} primary /> : null}
        </div>
      </div>
    );
  }
  return (
    <div className="login">
      <form
        className="pn"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const r = await api<{ ok: boolean; needsCode?: boolean; challenge?: string }>("/api/auth/login", { method: "POST", json: { username, password } });
            if (r.needsCode && r.challenge) {
              setChallenge(r.challenge);
              return;
            }
            await done();
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <BrandMark size={48} />
        <h1>Game Tracker</h1>
        <p>Sign in to continue.</p>
        <div className="field">
          <label htmlFor="un">Username</label>
          <input id="un" className="inp" type="text" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus value={username} onChange={(e) => setUsername(e.target.value)} aria-invalid={error ? true : undefined} />
        </div>
        <div className="field">
          <label htmlFor="pw">Password</label>
          <input id="pw" className="inp" type="password" autoComplete="current-password" name="password" value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby="pw-h" />
          <span id="pw-h" className="hint bad" role="alert">
            {error ?? (ssoFailed ? SSO_FAILED : null)}
          </span>
        </div>
        <Button type="submit" variant="primary" size="lg" className="w-full mt-2" disabled={busy || !password || !username.trim()}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>
        {sso ? (
          <>
            <p className="login-or">or</p>
            <SsoButton label={sso.label} primary={false} />
          </>
        ) : null}
      </form>
    </div>
  );
}
