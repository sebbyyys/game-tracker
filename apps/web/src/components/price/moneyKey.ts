/** Sorts money by currency first: amounts in different currencies are never compared. */
export const moneyKey = (minor: number | null, currency: string | null): number | null =>
  minor === null || !currency ? null : (currency.charCodeAt(0) * 676 + currency.charCodeAt(1) * 26 + currency.charCodeAt(2)) * 1e9 + minor;
