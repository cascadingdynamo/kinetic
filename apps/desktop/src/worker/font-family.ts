/**
 * The CSS family a font asset is registered under, and what `h.font(id)` returns.
 * Always the hex of the id's UTF-8 bytes, so two different ids can never share a family.
 */
export function fontFamily(assetId: string): string {
  const hex = Array.from(new TextEncoder().encode(assetId), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  return `kinetic-font-${hex}`;
}
