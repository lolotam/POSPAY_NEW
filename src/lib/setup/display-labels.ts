/**
 * The setup wizard shows the English default names of categories and
 * accounts (they are the stored data and the codes of the seed). Only the
 * words on the screen are translated, through a key made from the name:
 * `Dairy & Eggs` is `dairyEggs`. A name without a message stays as it is.
 */
export function setupLabelKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+(.)?/g, (_match, next: string | undefined) => (next ? next.toUpperCase() : ''))
}
