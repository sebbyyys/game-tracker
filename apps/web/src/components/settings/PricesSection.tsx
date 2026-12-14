import { useQuery } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError } from "../../lib/api.ts";
import type { Settings } from "../../lib/types.ts";
import { Icon } from "../ui.tsx";
import { isRegion } from "../wishlist/price.ts";
import { searchOptions, useStores } from "../wishlist/queries.ts";
import "../../styles/wishlist.css";
import { Section, SRow, useSettingsSlice } from "./common.tsx";

const norm = (s: string) => s.trim().toLowerCase();

/** Where wishlist prices are looked for: the region, the stores to leave out, and which outside sources the server can use. */
export function PricesSection({ s }: { s: Settings }) {
  const saved = { region: s.prices.region, excluded: s.prices.excludedStores };
  const [region, setRegion] = useState(saved.region);
  const [excluded, setExcluded] = useState<string[]>(saved.excluded);
  const [filter, setFilter] = useState("");
  const [typed, setTyped] = useState("");
  const key = JSON.stringify(saved);
  useEffect(() => {
    setRegion(saved.region);
    setExcluded(saved.excluded);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const draftKey = JSON.stringify({ region: region.trim().toUpperCase(), excluded });
  const dirty = draftKey !== JSON.stringify({ region: saved.region.trim().toUpperCase(), excluded: saved.excluded });

  const { save } = useSettingsSlice("prices", {
    label: "Prices",
    dirty,
    reset: () => {
      setRegion(saved.region);
      setExcluded(saved.excluded);
    },
    patch: () => (isRegion(region) ? { prices: { region: region.trim().toUpperCase(), excludedStores: excluded } } : "Region must be a two-letter country code, like GB."),
  });

  const stores = useStores(saved.region);
  const list = stores.data ?? [];
  const hasList = list.length > 0;
  // Probe once whether IGDB search is set up: a 503 means no keys (or lookups off). It sends a two-letter term, nothing else.
  const probe = useQuery({ ...searchOptions("zz"), staleTime: 5 * 60_000 });
  const probeErr = probe.error instanceof ApiError ? probe.error : null;

  const toggle = (name: string, on: boolean) => setExcluded((cur) => (on ? (cur.some((x) => norm(x) === norm(name)) ? cur : [...cur, name]) : cur.filter((x) => norm(x) !== norm(name))));
  const addTyped = () => {
    const v = typed.trim();
    if (v) toggle(v, true);
    setTyped("");
  };
  const shown = list.filter((n) => norm(n).includes(norm(filter)));
  const regionBad = !isRegion(region);

  const search = probe.isPending ? "Checking…" : probe.isSuccess ? "On" : probeErr?.status === 503 ? "Off" : "On, but IGDB didn't answer just now";
  const searchHelp = probeErr?.status === 503 ? (/ENRICH/i.test(probeErr.message) ? "Outside lookups are turned off (ENRICH=off), so the wishlist can't search IGDB. You can still add games by title." : "Add IGDB_CLIENT_ID and IGDB_CLIENT_SECRET (free Twitch app keys) to the server's .env to search IGDB from the wishlist. Adding by title works without them.") : "Searching for games to add uses IGDB, through the server.";
  const priceSrc = stores.isPending ? "Checking…" : stores.isError ? "Not known" : hasList ? "IsThereAnyDeal, with Steam as a fallback" : "Steam only";
  const priceHelp = hasList ? "Prices come from IsThereAnyDeal for your region, with Steam when it has nothing." : "Add ITAD_API_KEY (a free IsThereAnyDeal key) to the server's .env to compare stores. Until then prices come from Steam.";

  return (
    <Section id="prices" title="Prices" help="Where wishlist prices are looked up. Your browser only talks to this app; the server makes the requests and sends only game titles.">
      <form
        className="st-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="form-grid st-grid3">
          <div className="field">
            <label htmlFor="st-region">Region</label>
            <input
              id="st-region"
              className="inp num"
              maxLength={2}
              value={region}
              autoComplete="off"
              aria-invalid={regionBad ? true : undefined}
              aria-describedby="st-region-h"
              onChange={(e) => setRegion(e.target.value.toUpperCase())}
            />
            <span id="st-region-h" className={`hint${regionBad ? " bad" : ""}`}>
              {regionBad ? "Two letters, like GB or US." : "Two-letter country code. Sets the currency and the stores."}
            </span>
          </div>
        </div>

        <h3 className="st-sub">Stores to leave out</h3>
        {excluded.length ? (
          <ul className="wl-st-chips" aria-label="Excluded stores">
            {excluded.map((n) => (
              <li key={n} className="wl-st-chip">
                {n}
                <button type="button" aria-label={`Include ${n} again`} onClick={() => toggle(n, false)}>
                  <Icon icon={X} size={13} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No stores are left out.</p>
        )}
        {hasList ? (
          <>
            <input className="inp" type="search" aria-label="Filter stores" placeholder="Filter stores" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ maxWidth: 280, marginTop: 8 }} />
            <div className="wl-st-list" role="group" aria-label="Stores">
              {shown.map((n) => (
                <label key={n}>
                  <input type="checkbox" checked={excluded.some((x) => norm(x) === norm(n))} onChange={(e) => toggle(n, e.target.checked)} />
                  {n}
                </label>
              ))}
              {shown.length === 0 ? <span className="muted">No store matches “{filter}”.</span> : null}
            </div>
          </>
        ) : (
          <>
            <p className="hint" style={{ marginTop: 4 }}>
              {stores.isPending ? "Loading the store list…" : "The store list comes from IsThereAnyDeal, which needs ITAD_API_KEY in the server's .env. Until then, type the names of stores to leave out, as IsThereAnyDeal spells them."}
            </p>
            <div className="st-addrow">
              <input
                className="inp"
                aria-label="Store name to leave out"
                placeholder="Store name"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addTyped();
                  }
                }}
              />
              <button type="button" className="btn" disabled={!typed.trim()} onClick={addTyped}>
                <Icon icon={Plus} />
                Leave out
              </button>
            </div>
          </>
        )}
      </form>

      <h3 className="st-sub">Sources</h3>
      <div className="wl-st-src" role="group" aria-label="Sources">
        <SRow title="Game search" help={searchHelp}>
          <span className={search === "On" ? "wl-on" : "muted"}>{search}</span>
        </SRow>
        <SRow title="Prices" help={priceHelp}>
          <span className={hasList ? "wl-on" : "muted"}>{priceSrc}</span>
        </SRow>
      </div>
    </Section>
  );
}

