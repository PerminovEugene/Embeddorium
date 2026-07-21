// Joins class names, dropping falsy entries. Keeps conditional `className`
// composition readable without pulling in a dependency for it.
export function cx(
  ...parts: (string | false | null | undefined)[]
): string {
  return parts.filter(Boolean).join(" ");
}
