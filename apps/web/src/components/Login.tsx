import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { BrandMark } from "./BrandMark.tsx";
import { api } from "../lib/api.ts";
import { keys } from "../lib/queries.ts";
import { Button } from "./ui.tsx";
import "../styles/profile.css";

export function Login() {
  const qc = useQueryClient();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="login">
      <form
        className="pn"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await api("/api/auth/login", { method: "POST", json: { username, password } });
            await qc.invalidateQueries({ queryKey: keys.auth });
            await qc.invalidateQueries({ queryKey: ["data"] });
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
            {error}
          </span>
        </div>
        <Button type="submit" variant="primary" size="lg" className="w-full mt-2" disabled={busy || !password || !username.trim()}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>
      </form>
    </div>
  );
}
