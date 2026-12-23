import { useQueryClient } from "@tanstack/react-query";
import { ImagePlus, LogOut, Trash2 } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { api } from "../../lib/api.ts";
import { keys, useAuthStatus, useProfile } from "../../lib/queries.ts";
import { toast } from "../../lib/undo.ts";
import type { Profile } from "../../lib/types.ts";
import { Avatar } from "../Avatar.tsx";
import { Button, Icon } from "../ui.tsx";
import { Section, SRow } from "./common.tsx";
import { Fold } from "./Fold.tsx";
import { TwoStepRow } from "./TwoStepRow.tsx";
import "../../styles/profile.css";

const AVATAR_SIZE = 256;

/** Shrinks any picture to a small centred square (WebP, or JPEG where WebP isn't supported), so the file stays tiny. */
export async function squareAvatar(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = AVATAR_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't resize pictures.");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
  bmp.close();
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/webp", 0.85));
  const out = blob && blob.type === "image/webp" ? blob : await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.88));
  if (!out) throw new Error("Couldn't resize that picture.");
  return out;
}

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** A short device name from the browser's user agent. */
function device(ua: string | null): string {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : null;
  return os ? `${browser} on ${os}` : browser;
}

/** Display name, username and picture (the account), plus password and signed-in devices when sign-in is on. */
export function ProfileSection() {
  const qc = useQueryClient();
  const status = useAuthStatus();
  const q = useProfile();
  const p = q.data;
  const passwordMode = status.data?.authMode === "password";
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: keys.auth });
  };
  const fail = (e: unknown) => toast((e as Error).message, { tone: "error" });

  return (
    <Section id="profile" title="Profile" help={passwordMode ? "Who you are in the app, and how you sign in." : "Your name and picture. Sign-in is off, so there's no password."}>
      {q.isError ? (
        <p className="st-err" role="alert">{(q.error as Error).message}</p>
      ) : !p ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          <PictureRow p={p} onDone={refresh} onError={fail} />
          <NameRow key={`n${p.displayName}`} label="Display name" field="displayName" value={p.displayName} max={40} help="Shown in the sidebar and the activity log." onDone={refresh} />
          <NameRow key={`u${p.username}`} label="Username" field="username" value={p.username} max={32} help="3 to 32 letters, numbers, dots, dashes or underscores. Capital letters don't matter when you sign in." autoComplete="username" onDone={refresh} />
          {passwordMode ? (
            <>
              <PasswordRow onDone={refresh} />
              {p.oidc ? <SsoRow p={p} onDone={refresh} /> : null}
              <TwoStepRow p={p} onDone={refresh} />
              <SessionsRow p={p} onDone={refresh} />
            </>
          ) : null}
        </>
      )}
    </Section>
  );
}

function PictureRow({ p, onDone, onError }: { p: Profile; onDone: () => Promise<void>; onError: (e: unknown) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const upload = async (file: File) => {
    setBusy(true);
    try {
      const blob = await squareAvatar(file);
      const form = new FormData();
      form.set("file", blob, "avatar");
      await api("/api/profile/avatar", { method: "POST", body: form });
      await onDone();
      toast("Changed your picture.");
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await api("/api/profile/avatar", { method: "DELETE" });
      await onDone();
      toast("Removed your picture.");
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <SRow title="Picture" help="Any image. It's shrunk to a small square before it's saved on your server.">
      <Avatar user={p} size={56} className="pf-avatar" />
      <input ref={input} type="file" accept="image/*" hidden aria-label="Choose a picture" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} />
      <Button icon={ImagePlus} disabled={busy} onClick={() => input.current?.click()}>{p.avatarUrl ? "Change picture" : "Upload picture"}</Button>
      {p.avatarUrl ? <Button icon={Trash2} disabled={busy} onClick={() => void remove()}>Remove</Button> : null}
    </SRow>
  );
}

function NameRow({ label, field, value, max, help, autoComplete, onDone }: { label: string; field: "displayName" | "username"; value: string; max: number; help: string; autoComplete?: string; onDone: () => Promise<void> }) {
  const [v, setV] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = v.trim() !== value;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/profile", { method: "PATCH", json: { [field]: v.trim() } });
      await onDone();
      toast(`Changed your ${label.toLowerCase()}.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const id = `pf-${field}`;
  return (
    <SRow title={label} help={help}>
      <form className="pf-form" onSubmit={(e) => void save(e)}>
        <input id={id} className="inp" aria-label={label} value={v} maxLength={max} autoComplete={autoComplete ?? "off"} autoCapitalize="none" spellCheck={false} onChange={(e) => setV(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-e` : undefined} />
        <Button type="submit" variant="primary" disabled={busy || !dirty || !v.trim()}>Update</Button>
        {error ? <span id={`${id}-e`} className="pf-err" role="alert">{error}</span> : null}
      </form>
    </SRow>
  );
}

function PasswordRow({ onDone }: { onDone: () => Promise<void> }) {
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mismatch = again !== "" && again !== next;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (next.length < 8) return setError("Use at least 8 characters for the new password.");
    if (next !== again) return setError("The two new passwords don't match.");
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ signedOut: number }>("/api/profile/password", { method: "POST", json: { currentPassword: cur, newPassword: next } });
      setCur("");
      setNext("");
      setAgain("");
      await onDone();
      toast(r.signedOut > 0 ? `Changed your password and signed out ${r.signedOut} other ${r.signedOut === 1 ? "device" : "devices"}.` : "Changed your password.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <SRow title="Password" help="At least 8 characters. Needs your current password, and signs out every other device.">
      <form className="pf-form pf-pw" onSubmit={(e) => void save(e)}>
        <input className="inp" type="password" aria-label="Current password" placeholder="Current password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
        <input className="inp" type="password" aria-label="New password" placeholder="New password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        <input className="inp" type="password" aria-label="Repeat the new password" placeholder="Repeat the new password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} aria-invalid={mismatch ? true : undefined} />
        <Button type="submit" variant="primary" disabled={busy || !cur || !next || !again}>Change password</Button>
        {error ? <span className="pf-err" role="alert">{error}</span> : null}
      </form>
    </SRow>
  );
}

/** Shown only once an account has signed in with single sign-on. Unlinking needs the password. */
function SsoRow({ p, onDone }: { p: Profile; onDone: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!p.oidc) return null;
  const host = (() => {
    try {
      return new URL(p.oidc.issuer).host;
    } catch {
      return p.oidc.issuer;
    }
  })();
  const unlink = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/profile/oidc/unlink", { method: "POST", json: { currentPassword: pw } });
      setPw("");
      setAsking(false);
      await onDone();
      toast("Unlinked single sign-on.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <SRow title="Single sign-on" help={`Linked to ${host}${p.oidc.email ? ` as ${p.oidc.email}` : ""}. Signing in this way skips the two-step code.`}>
      {asking ? (
        <form className="pf-form" onSubmit={(e) => void unlink(e)}>
          <input className="inp" type="password" aria-label="Current password" placeholder="Current password" autoComplete="current-password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} />
          <Button type="submit" variant="danger" disabled={busy || !pw}>Unlink</Button>
          <Button onClick={() => { setAsking(false); setPw(""); setError(null); }}>Cancel</Button>
          {error ? <span className="pf-err" role="alert">{error}</span> : null}
        </form>
      ) : (
        <Button onClick={() => setAsking(true)}>Unlink</Button>
      )}
    </SRow>
  );
}

function SessionsRow({ p, onDone }: { p: Profile; onDone: () => Promise<void> }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const others = p.sessions.filter((s) => !s.current).length;
  const signOutOthers = async () => {
    setBusy(true);
    try {
      const r = await api<{ signedOut: number }>("/api/profile/sessions/sign-out-others", { method: "POST" });
      await onDone();
      toast(`Signed out ${r.signedOut} other ${r.signedOut === 1 ? "device" : "devices"}.`);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  const signOut = async () => {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } finally {
      await qc.invalidateQueries({ queryKey: keys.auth });
    }
  };
  return (
    <Fold title="Signed-in devices" status={p.sessions.length === 1 ? "1 device" : `${p.sessions.length} devices`}>
      <SRow title="Other devices" help={others === 0 ? "Only this device is signed in." : `${others} other ${others === 1 ? "device is" : "devices are"} signed in.`}>
        <Button disabled={busy || others === 0} onClick={() => void signOutOthers()}>Sign out other devices</Button>
      </SRow>
      <ul className="pf-sessions" aria-label="Signed-in devices">
        {p.sessions.slice(0, 6).map((s) => (
          <li key={s.id}>
            <span className="pf-dev">{device(s.userAgent)}{s.current ? <span className="pf-now">This device</span> : null}</span>
            <span className="muted">Signed in {when(s.createdAt)}</span>
          </li>
        ))}
        {p.sessions.length > 6 ? <li className="muted">and {p.sessions.length - 6} more</li> : null}
      </ul>
      <div className="st-foot">
        <button type="button" className="btn" onClick={() => void signOut()}>
          <Icon icon={LogOut} />Sign out
        </button>
      </div>
    </Fold>
  );
}
