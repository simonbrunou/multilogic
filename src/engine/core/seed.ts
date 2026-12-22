// JavaScript seeds can contain unpaired surrogates. Send the original
// UTF-16 code units so the Rust JSON reader never has to decode those as text.
export function seedUnits(seed: string): number[] {
  return Array.from({ length: seed.length }, (_, i) => seed.charCodeAt(i));
}
