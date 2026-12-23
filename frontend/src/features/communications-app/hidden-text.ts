/**
 * The characters of a reply the owner cannot see, so that what the room shows would not be all that is sent: control and
 * format characters (those that turn the reading direction among them), what Unicode says is drawn as nothing, and the
 * empty braille cell. A line break, a tab and what emoji and some scripts are joined with are ordinary text. The same
 * set as the server's (communications/domain/text_rules.py, `hidden_in_body`), which refuses a text that holds any of them.
 */
const HIDDEN =
  /(?!\n|\t|\u200c|\u200d|\ufe0e|\ufe0f)[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/gu;
/** Hidden characters named in a message, as many as the server's own refusal names. */
const MAX_NAMED = 3;

/** The hidden characters of the text by their Unicode names ("U+200B"), each once, at most three; none: nothing is hidden. */
export function hiddenIn(text: string): string[] {
  const found = new Set(text.replaceAll("\r\n", "\n").match(HIDDEN));
  return [...found]
    .slice(0, MAX_NAMED)
    .map(
      (one) =>
        `U+${(one.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`,
    );
}

/**
 * What taking them out does besides: `turns` when a character that turns the reading direction goes, so the words may
 * come in another order, and `breaks` when a lone carriage return becomes a line break.
 */
export function removalOf(text: string): { turns: boolean; breaks: boolean } {
  return {
    turns: /\p{Bidi_Control}/u.test(text),
    breaks: /\r(?!\n)/.test(text),
  };
}

/** The text without them; a lone carriage return becomes a line break. */
export function withoutHidden(text: string): string {
  return text.replaceAll(/\r\n?/g, "\n").replaceAll(HIDDEN, "");
}
