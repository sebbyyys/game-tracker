import { useEffect, useState } from "react";
import { useSettings } from "../../lib/queries.ts";
import { useEnrichSources, type EnrichSources } from "../../lib/sources.ts";
import { Section, SRow, useSettingsSlice } from "./common.tsx";

interface Source {
  id: keyof EnrichSources;
  name: string;
  adds: string;
  env: string[] | null;
}

const SOURCES: Source[] = [
  { id: "igdb", name: "IGDB", adds: "Search results with covers, release dates, genres and lengths, and art for games not on Steam.", env: ["IGDB_CLIENT_ID", "IGDB_CLIENT_SECRET"] },
  { id: "steamgriddb", name: "SteamGridDB", adds: "Art for games that are not on Steam.", env: ["STEAMGRIDDB_API_KEY"] },
  { id: "steam", name: "Steam", adds: "Imports your library, and adds play time and achievements.", env: ["STEAM_API_KEY", "STEAM_ID"] },
  { id: "itad", name: "IsThereAnyDeal", adds: "Prices for games you want to buy.", env: ["ITAD_API_KEY"] },
  { id: "ggdeals", name: "GG.deals", adds: "Prices from key shops.", env: ["GGDEALS_API_KEY"] },
  { id: "wikipedia", name: "Wikipedia", adds: "Box art when nothing else has a picture. No key needed.", env: null },
];

const list = (names: string[]) => names.map((n, i) => (
  <span key={n}>
    {i > 0 ? (i === names.length - 1 ? " and " : ", ") : null}
    <code>{n}</code>
  </span>
));

/** Which outside sources the server can use. Keys live in the server's .env and are never shown here. */
export function SourcesSection() {
  const q = useEnrichSources();
  const settings = useSettings();
  const saved = settings.data?.details?.autoFill ?? true;
  const [autoFill, setAutoFill] = useState(saved);
  useEffect(() => setAutoFill(saved), [saved]);
  useSettingsSlice("details", {
    label: "Automatic details",
    dirty: autoFill !== saved,
    reset: () => setAutoFill(saved),
    patch: () => ({ details: { autoFill } }),
  });
  const s = q.data;
  const help = "Your browser only talks to this app. The server asks these sources, by game title only, and only when they are set up.";
  return (
    <Section id="sources" title="Sources" help={help}>
      {q.isError ? (
        <p className="st-err" role="alert">
          {(q.error as Error).message}
        </p>
      ) : !s ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          {!s.enrich ? (
            <p role="status">
              Lookups are turned off with <code>ENRICH=off</code>, so no source is contacted. Set <code>ENRICH=on</code> in the server's .env and restart it to use them.
            </p>
          ) : null}
          <SRow title="Fill in missing details automatically" help="Adds missing release dates, genres and lengths from IGDB and Steam. It never changes what you've entered.">
            <label className="check">
              <input type="checkbox" checked={autoFill} onChange={(e) => setAutoFill(e.target.checked)} aria-label="Fill in missing details automatically" />
              {autoFill ? "On" : "Off"}
            </label>
          </SRow>
          {SOURCES.map((src) => {
            const on = s.enrich && s[src.id];
            const needsKey = src.env != null && !s[src.id];
            return (
              <SRow
                key={src.id}
                title={src.name}
                help={
                  <>
                    {src.adds}
                    {s.enrich && needsKey && src.env ? (
                      <>
                        {" "}
                        To turn it on, set {list(src.env)} in the server's .env and restart the server.
                      </>
                    ) : null}
                  </>
                }
              >
                <span className="muted" data-source={src.id} data-on={on ? "on" : "off"}>
                  {on ? "On" : "Off"}
                </span>
              </SRow>
            );
          })}
        </>
      )}
    </Section>
  );
}
