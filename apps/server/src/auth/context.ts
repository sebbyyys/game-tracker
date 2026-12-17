import { AsyncLocalStorage } from "node:async_hooks";

/** Who is making the current request, so the activity log can say who did it without every service passing it along. */
const store = new AsyncLocalStorage<{ userId: number | null }>();

export const runAs = <T>(userId: number | null, fn: () => T): T => store.run({ userId }, fn);
export const currentUserId = (): number | null => store.getStore()?.userId ?? null;
