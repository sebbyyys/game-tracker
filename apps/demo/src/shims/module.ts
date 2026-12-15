/** Only the API-docs page uses this (to find a file on disk), and the demo has no docs page. */
export const createRequire = () => ({
  resolve: (): never => {
    throw new Error("Not available in the demo.");
  },
});
