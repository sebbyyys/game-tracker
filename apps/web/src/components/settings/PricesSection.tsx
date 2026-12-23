import { Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { Settings } from "../../lib/types.ts";
import { Icon } from "../ui.tsx";
import { MAX_SHOWN } from "../wishlist/history.ts";
import { isRegion } from "../wishlist/price.ts";
import { useStores, useWishlistStatus } from "../wishlist/queries.ts";
import "../../styles/wishlist.css";
import { Section, SectionLink, SRow, useSettingsSlice } from "./common.tsx";
import { Fold } from "./Fold.tsx";

const norm = (s: string) => s.trim().toLowerCase();

/** Where wishlist prices are looked for: the region, the stores to leave out, and which outside sources the server can use. */
export function PricesSection({ s }: { s: Settings }) {
  const saved = { region: s.prices.region, excluded: s.prices.excludedStores, shown: s.prices.shownStores, showKeys: s.prices.showKeyshops ?? true };
  const [region, setRegion] = useState(saved.region);
  const [excluded, setExcluded] = useState<string[]>(saved.excluded);
  const [shownStores, setShownStores] = useState<string[]>(saved.shown);
  const [showKeys, setShowKeys] = useState(saved.showKeys);
  const [filter, setFilter] = useState("");
  const [shownTyped, setShownTyped] = useState("");
  const [typed, setTyped] = useState("");
  const key = JSON.stringify(saved);
  useEffect(() => {
    setRegion(saved.region);
    setExcluded(saved.excluded);
    setShownStores(saved.shown);
    setShowKeys(saved.showKeys);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const draftKey = JSON.stringify({ region: region.trim().toUpperCase(), excluded, shown: shownStores, showKeys });
  const dirty = draftKey !== JSON.stringify({ region: saved.region.trim().toUpperCase(), excluded: saved.excluded, shown: saved.shown, showKeys: saved.showKeys });

  const { save } = useSettingsSlice("prices", {
    label: "Prices",
    dirty,
    reset: () => {
      setRegion(saved.region);
      setExcluded(saved.excluded);
      setShownStores(saved.shown);
      setShowKeys(saved.showKeys);
    },
    patch: () => (isRegion(region) ? { prices: { region: region.trim().toUpperCase(), excludedStores: excluded, shownStores, showKeyshops: showKeys } as Settings["prices"] } : "Region must be a two-letter country code, like GB."),
  });

  const stores = useStores(saved.region);
  const list = stores.data ?? [];
  const hasList = list.length > 0;
  // What the server has set up, from its configuration (no outside call).
  const status = useWishlistStatus();

  const toggle = (name: string, on: boolean) => setExcluded((cur) => (on ? (cur.some((x) => norm(x) === norm(name)) ? cur : [...cur, name]) : cur.filter((x) => norm(x) !== norm(name))));
  const addTyped = () => {
    const v = typed.trim();
    if (v) toggle(v, true);
    setTyped("");
  };
  const toggleShown = (name: string, on: boolean) =>
    setShownStores((cur) => (on ? (cur.some((x) => norm(x) === norm(name)) || cur.length >= MAX_SHOWN ? cur : [...cur, name]) : cur.filter((x) => norm(x) !== norm(name))));
  const addShownTyped = () => {
    const v = shownTyped.trim();
    if (v) toggleShown(v, true);
    setShownTyped("");
  };
  const full = shownStores.length >= MAX_SHOWN;
  const shown = list.filter((n) => norm(n).includes(norm(filter)));
  const regionBad = !isRegion(region);

  const search = status.isPending ? "Checking…" : status.isError ? "Not known" : status.data.search ? "On" : "Off";
  const searchHelp =
    status.data && !status.data.search
      ? status.data.prices === "off"
        ? "Outside lookups are turned off (ENRICH=off), so the wishlist can't search IGDB. You can still add games by title."
        : "IGDB isn't set up, so the wishlist can't search it. Adding by title works without it."
      : "Searching for games to add uses IGDB, through the server.";
  const itad = status.data ? status.data.prices === "itad" : hasList;
  const priceSrc = status.isPending ? "Checking…" : status.isError ? "Not known" : status.data.prices === "off" ? "Off (ENRICH=off)" : itad ? "IsThereAnyDeal, with Steam as a fallback" : "Steam only";
  const priceHelp = itad ? "Prices come from IsThereAnyDeal for your region, with Steam when it has nothing." : "IsThereAnyDeal isn't set up, so prices come from Steam only.";

  const keyshops = status.isPending ? "Checking…" : status.isError ? "Not known" : status.data.prices === "off" ? "Off (ENRICH=off)" : status.data.keyshops ? "GG.deals" : "Off";
  const keyshopsHelp = status.data?.keyshops
    ? "GG.deals gives one number per game: the best current price across its key shops (it includes CDKeys and Loaded, but doesn't say which shop). It's shown as \"Best key shop price via GG.deals\", next to store prices, and never counts as the best price. Key shops that IsThereAnyDeal names (CDKeys, Loaded, Kinguin and others) are listed by name."
    : "GG.deals isn't set up, so key shop prices aren't shown.";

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

        <Fold title="Stores to show side by side" status={shownStores.length === 0 ? "Best price only" : shownStores.length === 1 ? "1 store" : `${shownStores.length} stores`} dirty={JSON.stringify(shownStores) !== JSON.stringify(saved.shown)}>
          <p className="hint" id="st-shown-h">
            Pick up to {MAX_SHOWN}. The wishlist then shows each one's price next to the best price, and the price history graph draws a line for each.
          </p>
          {shownStores.length ? (
            <ul className="wl-st-chips" aria-label="Shown stores">
              {shownStores.map((n) => (
                <li key={n} className="wl-st-chip">
                  {n}
                  <button type="button" aria-label={`Stop showing ${n}`} onClick={() => toggleShown(n, false)}>
                    <Icon icon={X} size={13} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No stores chosen. The wishlist shows the best price only.</p>
          )}
          {hasList ? (
            <div className="wl-st-list" role="group" aria-label="Stores to show" aria-describedby="st-shown-h">
              {list.map((n) => {
                const on = shownStores.some((x) => norm(x) === norm(n));
                return (
                  <label key={n} className={!on && full ? "off" : undefined}>
                    <input type="checkbox" checked={on} disabled={!on && full} onChange={(e) => toggleShown(n, e.target.checked)} />
                    {n}
                  </label>
                );
              })}
            </div>
          ) : (
            <div className="st-addrow">
              <input
                className="inp"
                aria-label="Store name to show"
                placeholder="Store name"
                value={shownTyped}
                disabled={full}
                onChange={(e) => setShownTyped(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addShownTyped();
                  }
                }}
              />
              <button type="button" className="btn" disabled={!shownTyped.trim() || full} onClick={addShownTyped}>
                <Icon icon={Plus} />
                Show
              </button>
            </div>
          )}

        </Fold>

        <label className="check" style={{ marginTop: 16 }}>
          <input type="checkbox" role="switch" checked={showKeys} onChange={(e) => setShowKeys(e.target.checked)} />
          Show key shop prices
        </label>
        <p className="hint">Key shops sell activation keys, so check the seller before you buy. Turn this off to hide their prices and skip the GG.deals lookup.</p>

        <Fold title="Stores to leave out" status={excluded.length === 0 ? "None" : `${excluded.length} left out`} dirty={JSON.stringify(excluded) !== JSON.stringify(saved.excluded)}>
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
                {stores.isPending ? "Loading the store list…" : "The store list comes from IsThereAnyDeal, which isn't set up. Until then, type the names of stores to leave out, as IsThereAnyDeal spells them."}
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
        </Fold>
      </form>

      <h3 className="st-sub">Price services</h3>
      <p className="hint">To set one up, see <SectionLink to="sources">Integrations</SectionLink>.</p>
      <div className="wl-st-src" role="group" aria-label="Price services">
        <SRow title="Game search" help={searchHelp}>
          <span className={search === "On" ? "wl-on" : "muted"}>{search}</span>
        </SRow>
        <SRow title="Prices" help={priceHelp}>
          <span className={itad ? "wl-on" : "muted"}>{priceSrc}</span>
        </SRow>
        <SRow title="Key shop prices" help={keyshopsHelp}>
          <span className={keyshops === "GG.deals" ? "wl-on" : "muted"}>{keyshops}</span>
        </SRow>
      </div>
    </Section>
  );
}

