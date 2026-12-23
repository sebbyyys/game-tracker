import { lazy, Suspense, useEffect, useState } from "react";
import { closeShare, useShareRequest } from "./store.ts";

// The drawing code only loads when something is shared.
const ShareDialog = lazy(() => import("./ShareDialog.tsx"));

export function ShareHost() {
  const request = useShareRequest();
  const [last, setLast] = useState(request);
  if (request && request !== last) setLast(request);
  // Stays for the exit transition, so the dialog fades out and gives focus back.
  useEffect(() => {
    if (request) return;
    const t = setTimeout(() => setLast(null), 250);
    return () => clearTimeout(t);
  }, [request]);
  const shown = request ?? last;
  return shown ? (
    <Suspense fallback={null}>
      <ShareDialog key={shown.n} request={shown} open={request !== null} onClose={closeShare} />
    </Suspense>
  ) : null;
}
