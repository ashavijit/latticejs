/** Joins class names, dropping anything falsy. The only class-composition helper. */
export function cn(...values: (string | false | null | undefined)[]): string {
  return values.filter(Boolean).join(" ")
}
