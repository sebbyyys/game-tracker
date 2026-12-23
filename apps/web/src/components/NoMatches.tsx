import type { MouseEvent, ReactNode } from "react";

/** After clearing, focus goes to the list's search box (unless that would pop up a touch keyboard), else to the list. */
function focusAfterClear(scope: HTMLElement) {
  const search = window.matchMedia("(pointer: fine)").matches ? scope.querySelector<HTMLElement>("[data-filter-search]") : null;
  const target = search ?? scope.querySelector<HTMLElement>("[data-filter-list], .tw, ul.cl, .gl") ?? scope;
  if (!target.hasAttribute("tabindex") && !target.matches("input, button, a[href]")) target.setAttribute("tabindex", "-1");
  target.focus({ preventScroll: true });
}

/** What every list shows when its search or filters leave nothing. `onClear` must clear all of them. */
export function NoMatches({ onClear, children }: { onClear: () => void; children?: ReactNode }) {
  const clear = (e: MouseEvent<HTMLButtonElement>) => {
    const scope = e.currentTarget.closest<HTMLElement>("dialog, [role=dialog], main") ?? document.body;
    onClear();
    // Once the rows are back and this button is gone.
    requestAnimationFrame(() => focusAfterClear(scope));
  };
  return (
    <div className="nomatch">
      <p>Nothing matches these filters.{children ? <> {children}</> : null}</p>
      <button type="button" className="btn" onClick={clear}>
        Clear filters
      </button>
    </div>
  );
}
