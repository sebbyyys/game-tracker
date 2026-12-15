/** Server-only packages (Postgres driver, xlsx reader) that the demo never reaches. */
const off = (): never => {
  throw new Error("Not available in the demo.");
};
export default off;
export const migrate = off;
export const drizzle = off;
export const Pool = off;
