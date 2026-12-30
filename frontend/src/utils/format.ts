/**
 * Scores and wagers are expressed in points, without a currency symbol.
 */
export function formatMoney(n: number): string {
  return String(n);
}

/**
 * Formats a score delta with an explicit plus sign for positive values.
 */
export function formatMoneyChange(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}
