import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useSize } from "../charts/useSize.ts";
import { changeTimes, labelBaselines, monthTicks, niceScale, stepPath, valueAt, type Mark, type Plotted } from "./history.ts";
import { formatMinor } from "./price.ts";

const PAD = { l: 52, r: 12, t: 12, b: 26 };
const fmtDate = (t: number, withYear = true) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : null) });
const money = (v: number, cur: string) => formatMinor(v, cur).replace(/\.00$/, "");

/** The series mark: a solid stroke for stores, dashed for key shops, so identity never rests on colour alone. */
export function Swatch({ slot, dashed }: { slot: number; dashed: boolean }) {
  return (
    <svg className="wl-sw" width="22" height="8" viewBox="0 0 22 8" aria-hidden="true">
      <line x1="1" y1="4" x2="21" y2="4" className={`wl-line s${slot + 1}`} strokeDasharray={dashed ? "6 4" : undefined} />
    </svg>
  );
}

/**
 * Hand-built SVG step chart: one line per store, each price holding until the next change. The pointer (or arrow keys)
 * snaps a crosshair to the nearest recorded moment and one tooltip lists every series at that moment. `marks` are the
 * labelled horizontal lines (lowest ever, your target): each has its own dash pattern, so none rests on colour.
 */
export function PriceChart({ plotted, currency, marks = [], height = 220, now = Date.now() }: { plotted: Plotted[]; currency: string; marks?: Mark[]; height?: number; now?: number }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const descId = useId();
  const times = useMemo(() => changeTimes(plotted), [plotted]);

  const w = Math.max(size.width, 240);
  const h = height;
  const iw = w - PAD.l - PAD.r;
  const ih = h - PAD.t - PAD.b;
  const first = times[0] ?? now;
  const end = Math.max(now, times[times.length - 1] ?? now);
  const t0 = first === end ? first - 86_400_000 : first;
  const maxPrice = Math.max(0, ...plotted.flatMap((p) => p.series.points.map((q) => q.priceMinor)), ...marks.map((m) => m.priceMinor));
  const scale = niceScale(maxPrice);
  const x = (t: number) => PAD.l + ((t - t0) / (end - t0)) * iw;
  const y = (v: number) => PAD.t + ih - (v / scale.max) * ih;
  const markYs = marks.map((m) => y(m.priceMinor));
  const markText = labelBaselines(markYs, PAD.t + ih - 3);
  const multiYear = new Date(t0).getFullYear() !== new Date(end).getFullYear();
  const xticks = useMemo(() => monthTicks(t0, end, Math.max(2, Math.floor(iw / 90))), [t0, end, iw]);

  const hoverT = hover != null ? times[hover] : undefined;
  const nearest = (clientX: number, el: Element) => {
    const px = clientX - el.getBoundingClientRect().left;
    let best = 0;
    let bd = Infinity;
    times.forEach((t, i) => {
      const d = Math.abs(x(t) - px);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  };
  const onMove = (e: PointerEvent<SVGRectElement>) => times.length && setHover(nearest(e.clientX, e.currentTarget));
  const onKey = (e: KeyboardEvent) => {
    if (!times.length) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      setHover((i) => (i == null ? (e.key === "ArrowLeft" ? times.length - 1 : 0) : Math.max(0, Math.min(times.length - 1, i + (e.key === "ArrowLeft" ? -1 : 1)))));
    } else if (e.key === "Escape" && hover != null) {
      e.stopPropagation();
      setHover(null);
    }
  };

  const tipLeft = hoverT != null ? Math.min(Math.max(x(hoverT), 90), w - 90) : 0;

  return (
    <div className="wl-chart" ref={ref} style={{ height: h }}>
      <svg
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        role="group"
        aria-label="Price history chart. Left and right arrow keys move between price changes. The table view lists the same numbers."
        aria-describedby={descId}
        tabIndex={0}
        onKeyDown={onKey}
        onBlur={() => setHover(null)}
      >
        <g className="wl-grid">
          {scale.ticks.map((v) => (
            <g key={v}>
              <line x1={PAD.l} x2={w - PAD.r} y1={y(v)} y2={y(v)} className={v === 0 ? "base" : undefined} />
              <text x={PAD.l - 8} y={y(v)} dy="0.32em" textAnchor="end">
                {money(v, currency)}
              </text>
            </g>
          ))}
          {xticks.map((t) => (
            <text key={t} x={x(t)} y={h - 6} textAnchor="middle">
              {new Date(t).toLocaleDateString("en-GB", multiYear ? { month: "short", year: "2-digit" } : { month: "short" })}
            </text>
          ))}
        </g>
        {marks.map((m, i) => (
          <line key={m.kind} className={`wl-mark ${m.kind}`} x1={PAD.l} x2={w - PAD.r} y1={markYs[i]} y2={markYs[i]} />
        ))}
        {plotted.map(({ series, slot }) => (
          <path
            key={series.store}
            className={`wl-line s${slot + 1}`}
            fill="none"
            strokeDasharray={series.kind === "keyshop" ? "6 4" : undefined}
            d={stepPath(
              series.points.map((p) => ({ x: x(Date.parse(p.at)), y: y(p.priceMinor) })),
              x(end),
            )}
          />
        ))}
        {plotted.map(({ series, slot }) => {
          const p = series.points[series.points.length - 1];
          return p ? <circle key={series.store} className={`wl-dot s${slot + 1}`} cx={x(end)} cy={y(p.priceMinor)} r={4} /> : null;
        })}
        {marks.map((m, i) => (
          <text key={m.kind} className="wl-mark-t" x={PAD.l + 6} y={markText[i]}>
            {m.label}
          </text>
        ))}
        {hoverT != null ? (
          <g pointerEvents="none">
            <line className="wl-cross" x1={x(hoverT)} x2={x(hoverT)} y1={PAD.t} y2={PAD.t + ih} />
            {plotted.map(({ series, slot }) => {
              const v = valueAt(series, hoverT);
              return v == null ? null : <circle key={series.store} className={`wl-dot s${slot + 1}`} cx={x(hoverT)} cy={y(v)} r={4} />;
            })}
          </g>
        ) : null}
        <rect x={PAD.l} y={PAD.t} width={iw} height={ih} fill="transparent" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} />
      </svg>
      <span id={descId} className="vh">
        {[...plotted.map(({ series }) => `${series.store}: ${series.points.length} price ${series.points.length === 1 ? "point" : "points"}`), ...marks.map((m) => m.label)].join(". ")}
      </span>
      {hoverT != null ? (
        <div className="wl-tip" style={{ left: tipLeft }} role="status">
          <div className="wl-tip-d">{fmtDate(hoverT)}</div>
          {plotted.map(({ series, slot }) => {
            const v = valueAt(series, hoverT);
            return (
              <div className="wl-tip-r" key={series.store}>
                <Swatch slot={slot} dashed={series.kind === "keyshop"} />
                <b>{v == null ? "—" : formatMinor(v, currency)}</b>
                <span>{series.store}</span>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
