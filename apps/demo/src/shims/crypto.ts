/** Only the login code uses these, and the demo has no login. */
const off = (): never => {
  throw new Error("Not available in the demo.");
};
export const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));
export const createHash = off;
export const createHmac = off;
export const randomInt = off;
export const scrypt = off;
export const timingSafeEqual = off;
