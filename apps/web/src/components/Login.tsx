import { useQueryClient } from "@tanstack/react-query";
import { Gamepad2 } from "lucide-react";
import { useState } from "react";
import { api } from "../lib/api.ts";
import { keys } from "../lib/queries.ts";
import { Button, Icon } from "./ui.tsx";

export function Login() {
  const qc = useQueryClient();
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
            await api("/api/auth/login", { method: "POST", json: { password } });
            await qc.invalidateQueries({ queryKey: keys.auth });
            await qc.invalidateQueries({ queryKey: ["data"] });
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <span className="logo" style={{ width: 36, height: 36 }}>
          <Icon icon={Gamepad2} size={20} />
        </span>
        <h1>Game Tracker</h1>
        <p>Enter the app password to continue.</p>
        <div className="field">
          <label htmlFor="pw">Password</label>
          <input id="pw" className="inp" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby="pw-h" />
          <span id="pw-h" className="hint bad" role="alert">
            {error}
          </span>
        </div>
        <Button type="submit" variant="primary" size="lg" className="w-full mt-2" disabled={busy || !password}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>
      </form>
    </div>
  );
}
