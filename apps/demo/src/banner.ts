import { onStatus, resetDemo, status } from "./bridge.ts";
import "./demo.css";

const REPO = "https://github.com/sebbyyys/game-tracker";

/** A slim notice above the app: what this is, a way to start over, and where to get the real thing. */
function mount() {
  const bar = document.createElement("div");
  bar.className = "demo-bar";
  bar.setAttribute("role", "region");
  bar.setAttribute("aria-label", "About this demo");
  const text = Object.assign(document.createElement("p"), { textContent: "Demo: everything here is made up and stays in your browser.", title: "Game cover images are the property of their respective publishers, shown via Steam." });
  const extra = Object.assign(document.createElement("span"), { className: "demo-extra" });
  const notice = Object.assign(document.createElement("span"), { className: "demo-extra demo-updated", textContent: " The demo was updated, so it started over.", hidden: true });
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
  actions.append(reset, get);
  bar.append(text, actions);
  document.body.prepend(bar);
  // The sidebar is as tall as the window; shorten it by the notice so its footer links stay on screen.
  new ResizeObserver(() => document.documentElement.style.setProperty("--demo-bar", `${bar.offsetHeight}px`)).observe(bar);

  let noticeTimer: number | undefined;
  onStatus(() => {
    if (status.updated && noticeTimer === undefined) {
      noticeTimer = window.setTimeout(() => {
        status.updated = false;
        notice.hidden = true;
      }, 6000);
    }
    notice.hidden = !status.updated;
    extra.textContent = status.failed
      ? " The demo couldn't start in this browser."
      : status.persistent === false
        ? " Changes in this tab aren't saved (another tab has the demo open)."
        : "";
  });
}
mount();
