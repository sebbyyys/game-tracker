import { lazy, Suspense } from "react";
import { useAddRequest } from "./store.ts";

const AddGameSheet = lazy(() => import("./AddGameSheet.tsx"));

/** Mounted once in the app shell: shows the Add game sheet whenever anything asks for it (see `openAddGame`). */
export function AddGameHost() {
  const [request, close] = useAddRequest();
  if (!request) return null;
  return (
    <Suspense fallback={null}>
      <AddGameSheet key={request.n} request={request} onClose={close} />
    </Suspense>
  );
}
