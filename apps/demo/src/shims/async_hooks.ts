/** Stand-in for node:async_hooks. The demo has one person and no sign-in, so "who is making this request" is just the last value set. */
export class AsyncLocalStorage<T> {
  private store: T | undefined;
  run<R>(store: T, fn: () => R): R {
    this.store = store;
    return fn();
  }
  getStore(): T | undefined {
    return this.store;
  }
}
export default { AsyncLocalStorage };
