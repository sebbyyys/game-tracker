/** Outbound lookups never run in the demo. */
export const lookup = async (): Promise<never> => {
  throw new Error("Not available in the demo.");
};
