import { useEffect, useState } from "react";
import { useSettings } from "../../lib/queries.ts";
import { useChannels } from "../../lib/notifications.ts";
import { useEnrichSources, type EnrichSources } from "../../lib/sources.ts";
import { Section, SRow, useSettingsSlice } from "./common.tsx";
import { Fold } from "./Fold.tsx";

type ServiceId = keyof EnrichSources | "ntfy" | "discord" | "webhook";

interface Service {
  id: ServiceId;
  name: string;
  adds: string;
  env: string[] | null;
}

const SERVICES: Service[] = [
  { id: "igdb", name: "IGDB", adds: "Search results with covers, release dates, genres and lengths, and art for games not on Steam.", env: ["IGDB_CLIENT_ID", "IGDB_CLIENT_SECRET"] },
  { id: "steamgriddb", name: "SteamGridDB", adds: "Art for games that are not on Steam.", env: ["STEAMGRIDDB_API_KEY"] },
  { id: "steam", name: "Steam", adds: "Imports your library, and adds play time and achievements.", env: ["STEAM_API_KEY", "STEAM_ID"] },
  { id: "itad", name: "IsThereAnyDeal", adds: "Prices for games you want to buy.", env: ["ITAD_API_KEY"] },
  { id: "ggdeals", name: "GG.deals", adds: "Prices from key shops.", env: ["GGDEALS_API_KEY"] },
  { id: "wikipedia", name: "Wikipedia", adds: "Box art when nothing else has a picture.", env: null },
  { id: "ntfy", name: "ntfy", adds: "Sends price drops and release days to your phone.", env: ["NTFY_URL", "NTFY_TOKEN (only if your topic needs one)"] },
  { id: "discord", name: "Discord", adds: "Sends price drops and release days to a Discord channel, and posts starts and finishes if you turn that on.", env: ["DISCORD_WEBHOOK_URL"] },
  { id: "webhook", name: "Webhook", adds: "Tells another service of yours when a game is started or finished.", env: ["WEBHOOK_URL", "WEBHOOK_SECRET (only to sign what is sent)"] },
];

const servicesStatus = (on: number, all: number) => `${on} on, ${all - on} not set up`;

const list = (names: string[]) => names.map((n, i) => (
  <span key={n}>
    {i > 0 ? <br /> : null}
    <code>{n.split(" ")[0]}</code>
    {n.includes(" ") ? <span className="muted"> {n.slice(n.indexOf(" ") + 1)}</span> : null}
  </span>
));

/** Every outside service in one table: whether it is set up, what it adds, and which .env keys turn it on. Keys are never shown. */
export function SourcesSection() {
  const q = useEnrichSources();
  const channels = useChannels();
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
  const help = "Your browser only talks to this app. The server only uses services that are set up, and looks games up by title only.";
  const on = (id: ServiceId): boolean | undefined => {
    if (id === "ntfy" || id === "discord" || id === "webhook") return channels.isPending ? undefined : !!channels.data?.[id];
    return s ? s.enrich && s[id] : undefined;
  };
  return (
    <Section id="sources" title="Integrations" help={help}>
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
              Lookups are turned off with <code>ENRICH=off</code>, so nothing is looked up. Set <code>ENRICH=on</code> in the server's .env and restart it to use them.
            </p>
          ) : null}
          <SRow title="Fill in missing details automatically" help="Adds missing release dates, genres and lengths from IGDB and Steam. It never changes what you've entered.">
            <label className="check">
              <input type="checkbox" checked={autoFill} onChange={(e) => setAutoFill(e.target.checked)} aria-label="Fill in missing details automatically" />
              {autoFill ? "On" : "Off"}
            </label>
          </SRow>
          <Fold title="Services" status={s.enrich ? servicesStatus(SERVICES.filter((v) => on(v.id)).length, SERVICES.length) : "Lookups are off"} openOnLink>
            <p className="st-int-how">To turn a service on, add its keys to the server's .env file and restart the server. The keys stay there and are never entered here.</p>
            <div className="st-int-wrap">
              <table className="st-int">
                <thead>
                  <tr>
                    <th scope="col">Service</th>
                    <th scope="col">Status</th>
                    <th scope="col">What it does</th>
                    <th scope="col">Keys in .env</th>
                  </tr>
                </thead>
                <tbody>
                  {SERVICES.map((svc) => {
                    const v = on(svc.id);
                    return (
                      <tr key={svc.id}>
                        <th scope="row">{svc.name}</th>
                        <td data-label="Status">
                          <span className={`st-int-st${v ? " is-on" : ""}`} data-source={svc.id} data-on={v ? "on" : "off"}>
                            {v === undefined ? "Checking…" : v ? "On" : "Off"}
                          </span>
                        </td>
                        <td data-label="What it does">{svc.adds}</td>
                        <td data-label="Keys in .env">{svc.env ? list(svc.env) : <span className="muted">None needed</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Fold>
        </>
      )}
    </Section>
  );
}
