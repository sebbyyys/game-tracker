type Cb<T> = (err: unknown, value?: T) => void;
export const promisify =
  <T>(fn: (...args: any[]) => unknown) =>
  (...args: unknown[]) =>
    new Promise<T>((res, rej) => fn(...args, ((e, v) => (e ? rej(e) : res(v as T))) as Cb<T>));
