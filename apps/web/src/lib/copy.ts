/** Copy that also works on a plain-http page (a home server on the LAN), where navigator.clipboard is missing. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the old way */
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.cssText = "position:fixed;left:-9999px;top:0";
  // Everything outside an open modal dialog is inert and can't be selected, so the helper goes inside the topmost one.
  const dialog = [...document.querySelectorAll("dialog[open]")].at(-1);
  const back = document.activeElement as HTMLElement | null;
  (dialog ?? document.body).append(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  if (dialog) back?.focus({ preventScroll: true });
  return ok;
}
