/** Calendar → Releases → "Add to my calendar": the private link a calendar app subscribes to, and a one-off file. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, Copy, Download, Link2 } from "lucide-react";
import { useId, useState } from "react";
import { api, BASE } from "../../lib/api.ts";
import { copyText } from "../../lib/copy.ts";
import { useReleases } from "../../lib/notifications.ts";
import { toast } from "../../lib/undo.ts";
import { Dialog } from "../Dialog.tsx";
import { Button, ErrorState, Icon, Skeleton } from "../ui.tsx";

interface CalendarLink {
  key: string | null;
  /** APP_URL, when the server has one. */
  appUrl: string | null;
}

const KEY = ["calendar-link"];

export function CalendarLinkDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Release dates in your calendar" width={480} onSubmit={() => {}}>
      <Body />
    </Dialog>
  );
}

function Body() {
  const [wishlist, setWishlist] = useState(false);
  const releases = useReleases().data;
  const gamesId = useId();
  // The demo runs in your browser: there is no address for a calendar app to ask.
  const demo = document.documentElement.hasAttribute("data-demo");
  const only = wishlist ? "?only=wishlist" : "";
  const dated = releases?.items.some((r) => r.releaseDate && (!wishlist || (!r.owned && r.status === "backlog")));

  return (
    <div className="relcal">
      <div className="field">
        <span className="lbl" id={gamesId}>
          Games
        </span>
        <div className="seg-ctl lg" role="group" aria-labelledby={gamesId}>
          <button type="button" aria-pressed={!wishlist} onClick={() => setWishlist(false)}>
            All tracked
          </button>
          <button type="button" aria-pressed={wishlist} onClick={() => setWishlist(true)}>
            Wishlist only
          </button>
        </div>
      </div>

      {releases && !dated ? <p className="relcal-note">No coming release has an exact date yet. Dates appear in your calendar once they're known.</p> : null}

      {demo ? <p className="relcal-note">Not available in the demo. A link needs your own server.</p> : <LinkPart only={only} />}

      <div className="relcal-btns relcal-file">
        <a className="btn" href={`${BASE}/api/calendar/releases.ics${only}`} download="game-releases.ics">
          <Icon icon={Download} small />
          Download file
        </a>
        <span className="relcal-note">A file doesn't update on its own.</span>
      </div>
    </div>
  );
}

function LinkPart({ only }: { only: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => api<CalendarLink>("/api/calendar/link") });
  /** Which of the two buttons that end the old link is asking to be sure. */
  const [confirm, setConfirm] = useState<"new" | "off" | null>(null);
  const change = useMutation({
    mutationFn: (method: "POST" | "DELETE") => api<CalendarLink>("/api/calendar/link", { method }),
    onSuccess: (data, method) => {
      qc.setQueryData(KEY, data);
      setConfirm(null);
      if (method === "DELETE") toast("Turned off the calendar link.");
      else if (q.data?.key) toast("Made a new link. The old one no longer works.");
    },
    onError: (e) => toast(e.message, { tone: "error" }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["data"] }),
  });

  if (q.isError && !q.data) return <ErrorState error={q.error} retry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton rows={2} height={36} />;

  const { key, appUrl } = q.data;
  if (!key) {
    return (
      <>
        <p>Subscribe once in your calendar app, and release dates there follow your games.</p>
        <div className="relcal-btns">
          <Button variant="primary" icon={Link2} disabled={change.isPending} onClick={() => change.mutate("POST")}>
            Create link
          </Button>
        </div>
        <Hint />
      </>
    );
  }

  const origin = (appUrl && URL.canParse(appUrl) ? new URL(appUrl) : window.location).origin;
  const url = `${origin}${BASE}/api/calendar/feed/${key}.ics${only}`;
  const copy = async () => {
    if (await copyText(url)) toast("Copied the link.");
    else toast("Couldn't copy. Select the link and copy it yourself.", { tone: "error" });
  };

  return (
    <>
      <label className="field">
        <span className="lbl">Calendar link</span>
        <input className="inp" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <div className="relcal-btns">
        <Button variant="primary" icon={Copy} onClick={() => void copy()}>
          Copy link
        </Button>
        {/* webcal:// (webcals:// for https) opens the calendar app's "subscribe" window. */}
        <a className="btn" href={url.replace(/^http/, "webcal")}>
          <Icon icon={CalendarPlus} small />
          Open in calendar app
        </a>
      </div>
      <Hint />
      {confirm ? (
        <div className="relcal-confirm" role="group" aria-label={confirm === "new" ? "New link" : "Turn off"}>
          <p>{confirm === "new" ? "The old link stops working in every calendar that uses it." : "The link stops working in every calendar that uses it."}</p>
          <div className="relcal-btns">
            <Button variant="danger" disabled={change.isPending} onClick={() => change.mutate(confirm === "new" ? "POST" : "DELETE")}>
              {confirm === "new" ? "Make a new link" : "Turn off link"}
            </Button>
            <Button autoFocus onClick={() => setConfirm(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="relcal-btns">
          <Button onClick={() => setConfirm("new")}>New link</Button>
          <Button onClick={() => setConfirm("off")}>Turn off</Button>
        </div>
      )}
    </>
  );
}

const Hint = () => <p className="relcal-note">Anyone with this link can see these titles and dates. Google Calendar only works if this address can be reached from the internet.</p>;
