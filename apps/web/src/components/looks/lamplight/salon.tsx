/** Completed's salon hang, Lamplight's default view: the wall's settings. The card itself is loaded only when shown. */
import { lazy, Suspense } from "react";
import { coverName, yearSections } from "../../completed/wall.ts";
import { WallHeading } from "../../completed/CoverWall.tsx";
import type { WallConfig } from "../../DataTable.tsx";
import type { CompletedView } from "../../../lib/types.ts";

type Item = CompletedView["rows"][number];
const SalonCard = lazy(() => import("./SalonCard.tsx"));
/** With more than a few on the wall, a 10 out of 10 hangs large. */
export const SALON_FEW = 4;

export function salonWall(today: string, count: number): WallConfig<Item> {
  const big = (r: Item) => count > SALON_FEW && r.row?.score === 10;
  return {
    art: (r) => r.game,
    title: (r) => r.game.title,
    // Close to the stylesheet's own columns, so up and down arrows move by a row.
    cardWidth: () => 240,
    name: (r) => coverName(r.game.title, r.row?.score, r.row?.year, r.row?.hundredPercent),
    className: (r) => (big(r) ? "is-big" : undefined),
    cover: (r) => (
      <Suspense fallback={<span className="sa-art" />}>
        <SalonCard item={r} today={today} large={big(r)} />
      </Suspense>
    ),
    sections: (sorted, sort) =>
      yearSections(sorted, (r) => r.row?.year, sort)?.map(({ year, rows }) => {
        const title = year == null ? "No date" : String(year);
        return { key: title, label: title, rows, heading: <WallHeading title={title} summary={`${rows.length} ${rows.length === 1 ? "game" : "games"}`} /> };
      }) ?? null,
  };
}
