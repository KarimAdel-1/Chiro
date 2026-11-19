/**
 * Is extracted CV text usable? (spec 04 Req 15.1, ADR-024.) Code only, no model: three signals
 * that catch the files pdf.js reads badly.
 *
 * - `too_little_text`: fewer than 150 letters and digits per page. A scan with no text layer, or
 *   only a name and a page number in the layer, lands here.
 * - `unusual_characters`: under 85% of the characters are letters, digits, spaces or ordinary
 *   punctuation, or over 1% are replacement or private-use characters. Fonts without a
 *   character map come out as symbol soup.
 * - `few_words`: under half of the tokens look like words, or (for mostly Latin text) under 2%
 *   are common words in the languages CVs here are written in. Text drawn with shifted glyph
 *   codes has letters but no words.
 * - `fragmented`: with 20 or more lines, over 60% hold a single word. Design-tool exports draw
 *   each word on its own, and the text layer comes out one word per line, out of order.
 *
 * Pure, and returns numbers only: never any of the text.
 */

export type TextQuality = {
  ok: boolean;
  reasons: ("too_little_text" | "unusual_characters" | "few_words" | "fragmented")[];
  pages: number;
  charsPerPage: number;
  normalShare: number;
  wordShare: number;
  commonShare: number | null;
  singleWordLineShare: number;
};

export const MIN_CHARS_PER_PAGE = 150;
const MIN_NORMAL_SHARE = 0.85;
const MAX_BROKEN_SHARE = 0.01;
const MIN_WORD_SHARE = 0.5;
const MIN_COMMON_SHARE = 0.02;
const FRAGMENT_MIN_LINES = 20;
const MAX_SINGLE_WORD_LINES = 0.6;

/**
 * Short function words in English, Spanish, French, German, Portuguese, Italian and Dutch, plus
 * words every CV has. Only used to tell real Latin-script text from letter soup.
 */
const COMMON = new Set(
  (
    "a an and the of in on at to for with from by as is are was were be been i my me we our it " +
    "this that or not have has had will can experience skills education work years year team " +
    "de la el en y los las del con por para un una que es al lo su se " +
    "le les des et du au aux pour avec dans sur une est pas " +
    "der die das und mit von zu im ist ein eine bei auf für " +
    "do da dos das em com um uma não " +
    "il di che per con nel della " +
    "het een van en op voor met is"
  ).split(" "),
);

const NORMAL = /[\p{L}\p{N}\s.,;:!?'"’“”()\-–—/&@#%+*_|•·]/u;
const BROKEN = /[�-]/u;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const LATIN = /\p{Script=Latin}/u;
const WORDLIKE = /^[\p{L}\p{M}][\p{L}\p{M}'’.-]*$/u;

export function checkTextQuality(text: string, pages = 1): TextQuality {
  const chars = [...text];
  const nonSpace = chars.filter((c) => !/\s/u.test(c));
  const total = Math.max(1, nonSpace.length);
  const letters = nonSpace.filter((c) => LETTER_OR_DIGIT.test(c)).length;
  const normal = nonSpace.filter((c) => NORMAL.test(c)).length;
  const broken = nonSpace.filter((c) => BROKEN.test(c)).length;
  const latin = nonSpace.filter((c) => LATIN.test(c)).length;

  const tokens = text
    .split(/\s+/u)
    .map((t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter((t) => t.length >= 2);
  const wordlike = tokens.filter((t) => WORDLIKE.test(t)).length;
  const common = tokens.filter((t) => COMMON.has(t.toLowerCase())).length;

  const p = Math.max(1, pages);
  const charsPerPage = Math.round(letters / p);
  const normalShare = normal / total;
  const wordShare = tokens.length ? wordlike / tokens.length : 0;
  // The common-word test only means something for Latin-script text with enough words.
  const mostlyLatin = latin / total > 0.6 && tokens.length >= 40;
  const commonShare = mostlyLatin ? common / tokens.length : null;

  const lines = text.split("\n").filter((l) => l.trim());
  const singleWordLines = lines.filter((l) => l.trim().split(/\s+/u).length === 1).length;
  const singleWordLineShare = lines.length ? singleWordLines / lines.length : 0;

  const reasons: TextQuality["reasons"] = [];
  if (charsPerPage < MIN_CHARS_PER_PAGE) reasons.push("too_little_text");
  if (normalShare < MIN_NORMAL_SHARE || broken / total > MAX_BROKEN_SHARE)
    reasons.push("unusual_characters");
  if (wordShare < MIN_WORD_SHARE || (commonShare !== null && commonShare < MIN_COMMON_SHARE))
    reasons.push("few_words");
  if (lines.length >= FRAGMENT_MIN_LINES && singleWordLineShare > MAX_SINGLE_WORD_LINES)
    reasons.push("fragmented");

  const round = (x: number) => Math.round(x * 1000) / 1000;
  return {
    ok: reasons.length === 0,
    reasons,
    pages: p,
    charsPerPage,
    normalShare: round(normalShare),
    wordShare: round(wordShare),
    commonShare: commonShare === null ? null : round(commonShare),
    singleWordLineShare: round(singleWordLineShare),
  };
}
