export function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/** Lines with the text in their number or, when there is none, with every word of it in their name. */
export function findLines(
  lines: readonly string[],
  names: ReadonlyMap<string, string> | undefined,
  query: string,
): { byNumber: boolean; lines: string[] } {
  const text = normalizeText(query).trim().replace(/^linha\s+/, "");
  const numbered = text ? lines.filter((line) => normalizeText(line).includes(text)) : [];
  if (numbered.length > 0) return { byNumber: true, lines: numbered };
  const words = text.split(/[^a-z0-9]+/).filter(Boolean);
  if (text.length < 3 || words.length === 0) return { byNumber: false, lines: [] };
  return {
    byNumber: false,
    lines: lines.filter((line) => {
      const name = normalizeText(names?.get(line) ?? "");
      return words.every((word) => name.includes(word));
    }),
  };
}
