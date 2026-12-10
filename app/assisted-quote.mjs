// An exact match alone can remove the words that qualify it.
// Fail closed on ambiguous repetitions and inspect the unabridged field.
export function keepsContext(v, text) {
  if (!text.includes(v) || text.indexOf(v) !== text.lastIndexOf(v))
    return false;
  // A substring of a word, or a trimmed quotation that drops a qualifying
  // clause from the same sentence, can invert the direction.
  const index = text.indexOf(v),
    before = text.slice(0, index),
    after = text.slice(index + v.length);
  if (!(
    !(/[\p{L}\p{N}]$/u.test(before) && /^[\p{L}\p{N}]/u.test(v)) &&
    !(/[\p{L}\p{N}]$/u.test(v) && /^[\p{L}\p{N}]/u.test(after))
  ))
    return false;
  const omitted =
    before.split(/[.?!]/).at(-1) +
    " " +
    (/[.?!]$/.test(v) ? "" : after.split(/[.?!]/)[0]);
  return !/\b(?:not|never|no|unless|except|only|if|instead|provided|subject\s+to|withdrawn|vacated|without|pending|conditional|until)\b/i.test(
    omitted,
  );
}
