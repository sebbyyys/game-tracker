import { onStatus, resetDemo, status } from "./bridge.ts";
import "./demo.css";

const REPO = "https://github.com/sebbyyys/game-tracker";
const DISMISSED = "gt-demo-banner-dismissed";
const RESTARTED = { version: "The demo was updated, so it started over.", age: "The demo started over with fresh dates." };
/** How long the "started over" notice stays, unless it is dismissed first. */
const NOTICE_MS = 10_000;

// The app hides things that need a real server (such as the Steam sync notice) when this is set.
document.documentElement.setAttribute("data-demo", "");

const dismissed = () => {
  try {
    return localStorage.getItem(DISMISSED) === "1";
  } catch {
    return false;
  }
};

/** After dismissing, a small corner pill brings the notice (and Reset demo) back. */
function showPill() {
  const pill = Object.assign(document.createElement("button"), { type: "button", className: "demo-pill", textContent: "Demo" });
  pill.setAttribute("aria-label", "Show demo notice");
  pill.addEventListener("click", () => {
    try {
      localStorage.removeItem(DISMISSED);
    } catch {
      /* private mode: nothing was stored */
    }
    pill.remove();
    mount();
  });
  document.body.append(pill);
}

/** A slim notice above the app: what this is, a way to start over, and where to get the real thing. */
function mount(onlyForNotice = false) {
  if (dismissed() && !onlyForNotice) return showPill();
  const bar = document.createElement("div");
  bar.className = "demo-bar";
  bar.setAttribute("role", "region");
  bar.setAttribute("aria-label", "About this demo");
  const text = Object.assign(document.createElement("p"), { textContent: "Demo: everything here is made up and stays in your browser.", title: "Game cover images are the property of their respective publishers, shown via Steam." });
  const extra = Object.assign(document.createElement("span"), { className: "demo-extra" });
  const notice = Object.assign(document.createElement("span"), { className: "demo-extra demo-updated", hidden: true });
  notice.setAttribute("role", "status");
  text.append(extra, notice);
  const actions = document.createElement("div");
  actions.className = "demo-actions";
  const reset = Object.assign(document.createElement("button"), { type: "button", textContent: "Reset demo" });
  reset.addEventListener("click", async () => {
    reset.disabled = true;
    reset.textContent = "Resetting…";
    await resetDemo();
    location.reload();
  });
  const get = Object.assign(document.createElement("a"), { href: REPO, textContent: "Get Game Tracker", target: "_blank", rel: "noopener" });
  const close = Object.assign(document.createElement("button"), { type: "button", className: "demo-close", textContent: "\u00d7", title: "Hide this notice" });
  close.setAttribute("aria-label", "Dismiss demo notice");
  close.addEventListener("click", () => {
    try {
      localStorage.setItem(DISMISSED, "1");
    } catch {
      /* private mode: it comes back next visit */
    }
    status.restarted = null;
    bar.remove();
    document.documentElement.style.setProperty("--demo-bar", "0px");
    showPill();
  });
  actions.append(reset, get, close);
  bar.append(text, actions);
  document.body.prepend(bar);
  // The sidebar is as tall as the window; shorten it by the notice so its footer links stay on screen.
  new ResizeObserver(() => document.documentElement.style.setProperty("--demo-bar", `${bar.offsetHeight}px`)).observe(bar);

  let noticeTimer: number | undefined;
  const render = () => {
    if (status.restarted) {
      notice.textContent = ` ${RESTARTED[status.restarted]}`;
      noticeTimer ??= window.setTimeout(() => {
        status.restarted = null;
        notice.hidden = true;
        if (onlyForNotice && bar.isConnected) close.click(); // back to the pill, as the visitor left it
      }, NOTICE_MS);
    }
    notice.hidden = !status.restarted;
    extra.textContent = status.failed
      ? " The demo couldn't start in this browser."
      : status.persistent === false
        ? " Changes in this tab aren't saved (another tab has the demo open)."
        : "";
  };
  onStatus(render);
  render();
}
mount();
// Starting over loses the visitor's edits, so it is said even to someone who dismissed the bar on an earlier visit.
onStatus(() => {
  if (!status.restarted || !dismissed() || document.querySelector(".demo-bar")) return;
  document.querySelector(".demo-pill")?.remove();
  mount(true);
});
