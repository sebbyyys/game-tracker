import { Check, ChevronDown, Eye, ListChecks } from "lucide-react";
import { useRef, useState } from "react";
import { Menu, MenuOpt } from "../Menu.tsx";
import { Icon } from "../ui.tsx";
import { LAYOUTS, type OwnLayout, type PlayLayout } from "./layoutBits.tsx";

/** The desktop header's View menu: the layout, the order, time left, and picking several games. */
export function ViewMenu({
  layout,
  onLayout,
  own,
  sort,
  sorts,
  onSort,
  timeLeft,
  onHideTimeLeft,
  selecting,
  onSelect,
}: {
  layout: PlayLayout;
  onLayout: (v: PlayLayout) => void;
  own?: OwnLayout;
  sort: string;
  /** Empty when there is only one game, so nothing to order. */
  sorts: readonly { value: string; label: string }[];
  onSort: (v: string) => void;
  /** Offered only while progress is on; once off, it is switched back on in Settings. */
  timeLeft: boolean;
  onHideTimeLeft: () => void;
  selecting: boolean;
  onSelect: () => void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const pick = (act: () => void) => {
    setOpen(false);
    button.current?.focus();
    act();
  };
  return (
    <>
      <button ref={button} type="button" className="btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon icon={Eye} /> View <Icon icon={ChevronDown} />
      </button>
      <Menu anchor={button.current} open={open} onClose={() => setOpen(false)} label="View" align="end">
        <div className="mh">Layout</div>
        {own ? (
          <MenuOpt checked={own.on} onSelect={() => pick(own.onPick)}>
            <Icon icon={own.icon} /> {own.label}
            {own.on ? <Icon icon={Check} className="k" /> : null}
          </MenuOpt>
        ) : null}
        {LAYOUTS.map((l) => {
          const on = !own?.on && layout === l.value;
          return (
            <MenuOpt key={l.value} checked={on} onSelect={() => pick(() => onLayout(l.value))}>
              <Icon icon={l.icon} /> {l.label}
              {on ? <Icon icon={Check} className="k" /> : null}
            </MenuOpt>
          );
        })}
        {sorts.length ? <div className="mh">Sort</div> : null}
        {sorts.map((s) => (
          <MenuOpt key={s.value} checked={sort === s.value} onSelect={() => pick(() => onSort(s.value))}>
            {s.label}
            {sort === s.value ? <Icon icon={Check} className="k" /> : null}
          </MenuOpt>
        ))}
        <div className="mh">Other</div>
        {timeLeft ? (
          <button type="button" className="opt" role="menuitemcheckbox" aria-checked onClick={() => pick(onHideTimeLeft)}>
            Show time left
            <Icon icon={Check} className="k" />
          </button>
        ) : null}
        <MenuOpt onSelect={() => pick(onSelect)}>
          <Icon icon={ListChecks} /> {selecting ? "Done selecting" : "Select several games"}
        </MenuOpt>
      </Menu>
    </>
  );
}
