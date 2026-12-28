export function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

// Line names shorten some words, and the number of a place is written both ways, like Guará 2 and Guará II.
const SAME_WORD = new Map([
  ["rod", "rodoviaria"], ["rodov", "rodoviaria"], ["term", "terminal"], ["tag", "taguatinga"],
  ["cond", "condominio"], ["sta", "santa"], ["1", "i"], ["2", "ii"], ["3", "iii"],
]);
const LINKING_WORDS = new Set(["linha", "onibus", "de", "da", "do", "a", "ao", "e", "ate", "para", "pra"]);

function plainWords(text: string): string[] {
  return normalizeText(text).split(/[^a-z0-9]+/).filter(Boolean).map((word) => SAME_WORD.get(word) ?? word);
}

/** A text ready to be searched, with a space around each word. */
export function searchable(text: string): string {
  return ` ${plainWords(text).join(" ")} `;
}

/** The words of a search that say something: "Gama para W3 Sul" → gama, w3, sul. */
export function searchWords(query: string): string[] {
  return plainWords(query).filter((word) => !LINKING_WORDS.has(word));
}

/** Whether a word starts like the one typed. A single letter has to be the whole word, like in Setor O. */
export function hasWord(text: string, word: string): boolean {
  return text.includes(word.length === 1 ? ` ${word} ` : ` ${word}`);
}

/** One letter wrong, missing, extra or in the place of the next. */
function oneTypo(a: string, b: string): boolean {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return (
    a.slice(i + 1) === b.slice(i + 1) ||
    a.slice(i + 1) === b.slice(i) ||
    a.slice(i) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  );
}

export interface IndexedLine {
  line: string;
  digits: string;
  text: string;
}

/** Done once: a slow phone would feel it on each key. */
export function indexLines(lines: readonly string[], names?: ReadonlyMap<string, string>): IndexedLine[] {
  return lines.map((line) => ({
    line,
    digits: line.replace(/\D/g, ""),
    text: searchable(`${line} ${names?.get(line) ?? ""}`),
  }));
}

/** Lines with the text in their number or, when there is none, with every word of it in their name. */
export function findLines(index: readonly IndexedLine[], query: string): { byNumber: boolean; lines: string[] } {
  const text = normalizeText(query).trim().replace(/^(?:linha|onibus)\s+/, "");
  const result = (byNumber: boolean, found: readonly IndexedLine[]) => ({ byNumber, lines: found.map(({ line }) => line) });

  // The line 0.110 is also typed 0110, 0,110 or 110, and 110.2 is typed 1102.
  const digits = /^[\d\s.,/-]+$/.test(text) ? text.replace(/\D/g, "") : "";
  if (digits) {
    const bare = (number: string) => number.replace(/^0+/, "");
    const exact = index.filter((item) => bare(item.digits) === bare(digits));
    const written = index.filter((item) => !exact.includes(item) && item.line.includes(text));
    const others = index.filter((item) => item.digits.includes(digits) && !exact.includes(item) && !written.includes(item));
    const numbered = [...exact, ...written, ...others];
    if (numbered.length > 0) return result(true, numbered);
  }

  const words = searchWords(text);
  if (text.length < 3 || words.length === 0) return result(false, []);
  const named = index.filter((item) => words.every((word) => hasWord(item.text, word)));
  if (named.length > 0) return result(false, named);
  return result(false, index.filter((item) => {
    const own = item.text.split(" ");
    return words.every((word) => hasWord(item.text, word) || (word.length > 4 && own.some((other) => oneTypo(other, word))));
  }));
}
