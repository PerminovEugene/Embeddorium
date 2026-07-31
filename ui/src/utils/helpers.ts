/**
 * Render a snake_case backend identifier as human copy: `validate_source`
 * becomes "Validate source", `failed_permanent` becomes "Failed permanent".
 *
 * Sentence case rather than Title Case, because these read as phrases in a
 * sentence, not as proper names — and because that is the register the rest of
 * the interface copy is written in.
 */
export const humanizeKey = (key: string): string => {
  const words = key.replace(/[_-]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : words;
};

export const validatePort = (port: string): boolean => {
  if (!port.trim()) return false;
  return !isNaN(parseInt(port));
};

export const validateModelName = (name: string): boolean => {
  if (!name.trim()) return false;
  return name.length > 0;
};

// Positional template placeholders: {{0}} takes variables[0], {{1}} takes
// variables[1], and so on. Mirrors the server-side renderer in
// backend/shared/models/template.py, which is authoritative for DB search —
// this copy serves /compare (which persists nothing) and inline previews.
//
// Only digits are recognised, so a non-numeric {{foo}} is not a placeholder and
// is left as literal text. A numeric placeholder with no matching value is also
// left as-is here rather than throwing: /compare has no server-side validation
// step to surface an error through, and showing the unsubstituted placeholder
// makes the gap visible in the results.
// ASCII [0-9] deliberately, not \d: this must stay identical to the server's
// pattern in backend/shared/models/template.py, and Python's \d additionally
// matches Unicode decimal digits while JavaScript's does not. Using \d here
// would let the server substitute a placeholder the preview showed as literal.
export const PLACEHOLDER_PATTERN = /\{\{\s*([0-9]+)\s*\}\}/g;

// Anything shaped like a placeholder. Used only to catch the near-misses below.
const BRACED_PATTERN = /\{\{[^{}]*\}\}/g;
const VALID_PLACEHOLDER = /^\{\{\s*[0-9]+\s*\}\}$/;

export const substituteVariables = (
  text: string,
  variables: { id: string; input: string }[]
): string => {
  if (!text) return text;

  return text.replace(PLACEHOLDER_PATTERN, (match, index: string) => {
    const variable = variables[Number(index)];
    return variable ? variable.input : match;
  });
};

/** Every distinct placeholder position used in `text`, ascending. */
export const placeholderIndices = (text: string): number[] => {
  if (!text) return [];
  const found = new Set<number>();
  for (const match of text.matchAll(PLACEHOLDER_PATTERN)) {
    found.add(Number(match[1]));
  }
  return [...found].sort((a, b) => a - b);
};

/**
 * How many values a group must supply to render `text`.
 *
 * The highest position plus one, not the count of distinct placeholders: a
 * template using only {{3}} still needs four values, because values are
 * addressed by position.
 */
export const templateArity = (text: string): number => {
  const indices = placeholderIndices(text);
  return indices.length ? indices[indices.length - 1] + 1 : 0;
};

/**
 * Braced tokens that look like placeholders but will never be substituted.
 *
 * A `{{O}}` (letter), `{{０}}` (fullwidth digit) or a `{{0}}` carrying a
 * zero-width character reads as a perfectly ordinary placeholder on screen, yet
 * matches nothing — so the query silently searches for its own placeholder text
 * and returns confident nonsense. These are reported rather than guessed at,
 * because correcting them automatically would mean running something other than
 * what the user wrote.
 */
export const malformedPlaceholders = (text: string): string[] => {
  if (!text) return [];
  return [...text.matchAll(BRACED_PATTERN)]
    .map((match) => match[0])
    .filter((token) => !VALID_PLACEHOLDER.test(token));
};

/**
 * Render a token so an invisible cause becomes visible.
 *
 * Escaping the non-printable and non-ASCII characters is the whole point: a
 * warning that displayed the raw token would look identical to a valid
 * placeholder and explain nothing.
 */
export const describeToken = (token: string): string =>
  token.replace(
    /[^\x20-\x7E]/g,
    (char) => `\\u${(char.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`
  );
