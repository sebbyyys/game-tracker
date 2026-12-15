/** Messages between the page (bridge.ts) and the worker (worker.ts). */
export interface FetchRequest {
  type: "fetch";
  id: number;
  method: string;
  /** Path and query with the site base removed, e.g. "/api/counts?x=1". */
  path: string;
  headers: [string, string][];
  body: ArrayBuffer | null;
}
export interface ResetRequest {
  type: "reset";
}
export type ToWorker = FetchRequest | ResetRequest;

export type FromWorker =
  | { type: "ready"; persistent: boolean; updated: boolean }
  | { type: "failed"; message: string }
  | { type: "response"; id: number; status: number; statusText: string; headers: [string, string][]; body: ArrayBuffer | null }
  | { type: "reset-done" };

/** Shown in place of anything that needs the real server. */
export const NOT_IN_DEMO = "Not available in the demo.";
