/** The share window: a live preview of the card, what goes on it, and Share, Copy and Download. All in the browser. */
import { Copy, Download, Share2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useEnrich, useGame, useGameIndex, useWrapped } from "../../lib/queries.ts";
import "../../styles/share.css";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../ui.tsx";
import { hasPicture, retryMissingImages, type ArtGameRef } from "./canvas.ts";
import {
  BADGE_MAX,
  CARD_LABEL,
  gameAlt,
  gameContent,
  gameInfo,
  hasFact,
  loadPrefs,
  savePrefs,
  summaryAlt,
  summaryContent,
  SWITCH_LABEL,
  SWITCHES,
  wallContent,
  wallPick,
  yearFavourite,
  yearGames,
  type CardKind,
  type GameCardKind,
  type SharePrefs,
  type Switch,
  type YearCardKind,
} from "./facts.ts";
import { SIZES, type SizeKey } from "./layout.ts";
import { renderCard, toPng, type CardInput } from "./render.ts";
import type { ShareRequest } from "./store.ts";
import { cardFilename } from "./text.ts";

interface Props {
  open: boolean;
  onClose: () => void;
}

export default function ShareDialog({ request, ...rest }: Props & { request: ShareRequest }) {
  return request.kind === "game" ? <GameShare gameId={request.gameId} completionId={request.completionId} {...rest} /> : <YearShare year={request.year} {...rest} />;
}

/** Card, size and switches, remembered between visits (your review and exact dates always start off). */
function usePrefs() {
  const [prefs, setPrefs] = useState(loadPrefs);
  const update = (patch: Partial<SharePrefs>) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    savePrefs(next);
  };
  return [prefs, update] as const;
}

interface SwitchRow {
  key: Switch;
  label: string;
  disabled: boolean;
  /** Why it can't be used. */
  note?: string;
}

const row = (key: Switch, note?: string | false, label = SWITCH_LABEL[key]): SwitchRow => ({ key, label, disabled: !!note, note: note || undefined });

function GameShare({ gameId, completionId, open, onClose }: Props & { gameId: number; completionId: number }) {
  const q = useGame(gameId);
  const enrich = useEnrich();
  const [prefs, update] = usePrefs();
  const [picked, setPicked] = useState<GameCardKind | null>(null);
  const info = useMemo(() => (q.data ? gameInfo(q.data, completionId) : null), [q.data, completionId]);
  const g = q.data?.game;
  const game = useMemo<ArtGameRef | null>(() => (g ? { id: g.id, title: g.title, artVersion: g.artVersion, artKinds: g.artKinds, artPrefs: g.artPrefs, steamAppId: g.steamAppId } : null), [g]);
  const art = !!game && hasPicture(game);
  // Without art it starts on the ticket, which uses none.
  const wanted = picked ?? (art ? (prefs.game ?? "finished") : "ticket");
  const card: GameCardKind = !art && wanted === "poster" ? "ticket" : wanted;
  const portraits = enrich.data?.enabled === true;
  const input = useMemo<CardInput | null>(
    () => (info && game && !enrich.isPending ? { card, size: prefs.size, game, info, portraits, show: prefs.show } : null),
    [card, info, game, prefs.size, prefs.show, portraits, enrich.isPending],
  );

  return (
    <ShareShell
      open={open}
      onClose={onClose}
      sub={g?.title}
      cards={(["finished", "ticket", "poster"] as const).map((c) => ({ value: c, disabled: c === "poster" && !art }))}
      card={card}
      onCard={(c) => {
        setPicked(c as GameCardKind);
        update({ game: c as GameCardKind });
      }}
      cardNote={!art && game ? "Poster needs a picture, and this game has none." : undefined}
      switches={info ? SWITCHES[card].map((s) => row(s, !hasFact(info, s) && "none recorded")) : []}
      prefs={prefs}
      update={update}
      input={input}
      alt={info ? `${gameAlt(card, gameContent(info, prefs.show, card))}. ${SIZES[prefs.size].label}.` : ""}
      filename={cardFilename(g?.title ?? "game", card, prefs.size)}
      problem={q.isError ? "Could not load this game. Close and try again." : q.data && !info && !q.isFetching ? "That finished run is no longer there." : null}
    />
  );
}

function YearShare({ year, open, onClose }: Props & { year: number }) {
  const q = useWrapped(year);
  const index = useGameIndex();
  const enrich = useEnrich();
  const [prefs, update] = usePrefs();
  const [picked, setPicked] = useState<YearCardKind | null>(null);
  const [leftOut, setLeftOut] = useState<ReadonlySet<number>>(() => new Set());
  const w = q.data;
  const games = useMemo(() => yearGames(w?.completions ?? []), [w]);
  const artOf = useMemo(() => new Map<number, ArtGameRef>((index.data ?? []).map((g) => [g.id, g])), [index.data]);
  const card: YearCardKind = w && games.length === 0 ? "summary" : (picked ?? prefs.year ?? "wall");
  const pick = useMemo(() => wallPick(games, leftOut), [games, leftOut]);
  const ready = !!w && !!index.data && !enrich.isPending;
  const portraits = enrich.data?.enabled === true;
  const nothing = card === "wall" && pick.count === 0;
  const input = useMemo<CardInput | null>(() => {
    if (!ready || nothing) return null;
    if (card === "wall") return { card, size: prefs.size, year, games, leftOut, artOf, portraits, show: prefs.show };
    const fav = yearFavourite(w!);
    return { card, size: prefs.size, wrapped: w!, art: (fav && artOf.get(fav.game.gameId)) || null, show: prefs.show };
  }, [ready, nothing, card, prefs.size, prefs.show, year, games, leftOut, artOf, portraits, w]);

  const switches = !w
    ? []
    : SWITCHES[card].map((s) => {
        if (card === "wall" && s === "score") return row(s, pick.count > BADGE_MAX ? "too many games" : !pick.shown.some((g) => g.score !== null) && "none recorded", `Scores (up to ${BADGE_MAX} games)`);
        if (s === "score") return row(s, w.avgScore === null && "none recorded");
        if (s === "hours") return row(s, !w.completedPlayedMin && "none recorded");
        if (s === "ach") return row(s, !w.achievements.unlocked && "none recorded");
        if (s === "goal") return row(s, !w.goal.goal && "no goal set");
        return row(s);
      });

  let alt = "";
  if (w && card === "wall") {
    const c = wallContent(year, pick, prefs.show);
    const names = pick.shown.slice(0, 12).map((g) => g.title);
    alt = `Year wall for ${year}: ${[c.count, c.hours].filter(Boolean).join(", ")}. Covers of ${names.join(", ")}${pick.count > names.length ? " and more" : ""}.`;
  } else if (w) alt = `${summaryAlt(summaryContent(w, prefs.show))}.`;

  return (
    <ShareShell
      open={open}
      onClose={onClose}
      sub={`Your ${year} in games`}
      cards={(["wall", "summary"] as const).map((c) => ({ value: c, disabled: c === "wall" && !!w && games.length === 0 }))}
      card={card}
      onCard={(c) => {
        setPicked(c as YearCardKind);
        update({ year: c as YearCardKind });
      }}
      cardNote={w && games.length === 0 ? "The wall needs a finished game." : undefined}
      switches={switches}
      prefs={prefs}
      update={update}
      input={input}
      alt={alt ? `${alt} ${SIZES[prefs.size].label}.` : ""}
      filename={cardFilename(year, card, prefs.size)}
      problem={q.isError ? "Could not load this year. Close and try again." : nothing && ready ? "Choose at least one game." : null}
    >
      {card === "wall" && games.length > 0 ? <ChooseGames games={games} leftOut={leftOut} onChange={setLeftOut} /> : null}
    </ShareShell>
  );
}

function ChooseGames({ games, leftOut, onChange }: { games: { gameId: number; title: string }[]; leftOut: ReadonlySet<number>; onChange: (s: ReadonlySet<number>) => void }) {
  const chosen = games.filter((g) => !leftOut.has(g.gameId)).length;
  const toggle = (id: number) => {
    const next = new Set(leftOut);
    if (!next.delete(id)) next.add(id);
    onChange(next);
  };
  return (
    <details className="sh-games">
      <summary>
        Choose games <span>{chosen === games.length ? `all ${games.length}` : `${chosen} of ${games.length}`}</span>
      </summary>
      <ul>
        {games.map((g) => (
          <li key={g.gameId}>
            <label className="check">
              <input type="checkbox" checked={!leftOut.has(g.gameId)} onChange={() => toggle(g.gameId)} />
              <span>{g.title}</span>
            </label>
          </li>
        ))}
      </ul>
      {chosen < games.length ? (
        <button type="button" className="btn sm" onClick={() => onChange(new Set())}>
          Choose all
        </button>
      ) : null}
    </details>
  );
}

interface Picture {
  input: CardInput;
  url: string;
  file: File;
  alt: string;
}

/** Draws the card whenever what goes on it changes. A slower, older drawing never replaces a newer one. */
function usePicture(input: CardInput | null, alt: string, filename: string) {
  const [picture, setPicture] = useState<Picture | null>(null);
  const [failed, setFailed] = useState<{ input: CardInput; message: string } | null>(null);
  const turn = useRef(0);
  useEffect(() => {
    if (!input) return;
    const mine = ++turn.current;
    void (async () => {
      try {
        const blob = await toPng(await renderCard(input));
        if (turn.current !== mine) return;
        setPicture({ input, url: URL.createObjectURL(blob), file: new File([blob], filename, { type: "image/png" }), alt });
        setFailed(null);
      } catch (e) {
        if (turn.current === mine) setFailed({ input, message: (e as Error).message || "Could not make the picture. Try again." });
      }
    })();
    return () => void turn.current++;
    // `alt` and `filename` follow from the input.
  }, [input]); // eslint-disable-line react-hooks/exhaustive-deps
  const url = picture?.url;
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  const error = failed && failed.input === input ? failed.message : null;
  /** The preview and the file match the choices on screen. */
  const fresh = !!input && picture?.input === input;
  return { picture: input ? picture : null, fresh, error };
}

function ShareShell({
  open,
  onClose,
  sub,
  cards,
  card,
  onCard,
  cardNote,
  switches,
  prefs,
  update,
  input,
  alt,
  filename,
  problem,
  children,
}: Props & {
  sub?: string;
  cards: { value: CardKind; disabled: boolean }[];
  card: CardKind;
  onCard: (c: CardKind) => void;
  cardNote?: string;
  switches: SwitchRow[];
  prefs: SharePrefs;
  update: (p: Partial<SharePrefs>) => void;
  input: CardInput | null;
  alt: string;
  filename: string;
  problem: string | null;
  children?: ReactNode;
}) {
  useEffect(() => retryMissingImages(), []); // before the first drawing
  const { picture, fresh, error } = usePicture(input, alt, filename);
  const [status, setStatus] = useState("");
  useEffect(() => setStatus(""), [input]);
  const file = picture?.file;
  const canShare = !!file && typeof navigator.share === "function" && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });
  const canCopy = typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function";
  const insecure = !!file && !canShare && !canCopy && !window.isSecureContext;
  const message = problem ?? error;

  // The file is made before the click, so the browser still counts these as yours.
  const share = async () => {
    try {
      await navigator.share({ files: [file!] });
    } catch (e) {
      if ((e as Error).name !== "AbortError") setStatus("Sharing didn't work. Download the picture instead.");
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": file! })]);
      setStatus("Picture copied.");
    } catch {
      setStatus("Copying didn't work. Download the picture instead.");
    }
  };
  const download = () => {
    const a = document.createElement("a");
    a.href = picture!.url;
    a.download = picture!.file.name;
    document.body.append(a);
    a.click();
    a.remove();
  };
  const size = SIZES[prefs.size];

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Share"
      sub={sub}
      width={900}
      // Nothing to submit; without this, Enter on a checkbox would close the window.
      onSubmit={() => {}}
      footer={
        <>
          {insecure ? <p className="sh-note">Open the app over https to share or copy from here. You can also press and hold the picture to save it.</p> : null}
          <p className="sh-status" role="status">
            {status}
          </p>
          {canShare ? (
            <button type="button" className="btn primary" disabled={!fresh} onClick={() => void share()}>
              <Icon icon={Share2} />
              Share
            </button>
          ) : null}
          {canCopy ? (
            <button type="button" className="btn" disabled={!fresh} onClick={() => void copy()}>
              <Icon icon={Copy} />
              Copy
            </button>
          ) : null}
          <button type="button" className={`btn${canShare ? "" : " primary"}`} disabled={!fresh} onClick={download}>
            <Icon icon={Download} />
            Download
          </button>
        </>
      }
    >
      <div className="sh">
        <div className="sh-stage" aria-busy={!message && !fresh}>
          {message ? (
            <p className="sh-msg" role="alert">
              {message}
            </p>
          ) : picture ? (
            <img className="sh-img" src={picture.url} alt={picture.alt} width={SIZES[picture.input.size].w} height={SIZES[picture.input.size].h} />
          ) : (
            <div className="sh-img skel" style={{ aspectRatio: `${size.w} / ${size.h}` }}>
              <span className="sr-only">Making the picture</span>
            </div>
          )}
        </div>
        <div className="sh-opts">
          <Choice label="Card" value={card} options={cards.map((c) => ({ ...c, label: CARD_LABEL[c.value] }))} onChange={onCard} note={cardNote} />
          <Choice
            label="Size"
            value={prefs.size}
            options={(Object.keys(SIZES) as SizeKey[]).map((k) => ({ value: k, label: SIZES[k].label }))}
            onChange={(v) => update({ size: v })}
          />
          {switches.length > 0 ? (
            <fieldset>
              <legend>Show</legend>
              <div className="sh-switches">
                {switches.map((s) => (
                  <label key={s.key} className="check">
                    <input type="checkbox" checked={prefs.show[s.key] && !s.disabled} disabled={s.disabled} onChange={(e) => update({ show: { ...prefs.show, [s.key]: e.target.checked } })} />
                    <span>
                      {s.label}
                      {s.note ? <small>, {s.note}</small> : null}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          {children}
        </div>
      </div>
    </Dialog>
  );
}

function Choice<T extends string>({ label, value, options, onChange, note }: { label: string; value: T; options: { value: T; label: string; disabled?: boolean }[]; onChange: (v: T) => void; note?: string }) {
  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="seg-ctl lg sh-seg">
        {options.map((o) => (
          <button key={o.value} type="button" aria-pressed={value === o.value} disabled={o.disabled} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
      {note ? <p className="sh-hint">{note}</p> : null}
    </fieldset>
  );
}
