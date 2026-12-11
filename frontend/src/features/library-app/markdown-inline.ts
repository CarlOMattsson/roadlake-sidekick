/**
 * The words of the library's Markdown: emphasis, code, links and `[[Title]]` in one run of text (markdown.ts reads the
 * blocks around them). What is not one of these parts stays the text it was.
 */
export type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "break" }
  | { kind: "em" | "strong" | "del"; children: Inline[] }
  | { kind: "link"; href: string; children: Inline[] }
  | { kind: "wiki"; title: string; label: string };

/** What the parts say, without their marks. */
export const wordsOf = (parts: readonly Inline[]): string =>
  parts
    .map((part) =>
      part.kind === "text" || part.kind === "code"
        ? part.text
        : part.kind === "break"
          ? " "
          : part.kind === "wiki"
            ? part.label
            : wordsOf(part.children),
    )
    .join("");

export const MAX_DEPTH = 10;
const MAX_LABEL = 1000;
const MAX_ADDRESS = 2048;
const MAX_LINK_TITLE = 300;
const MAX_TITLE = 400;

export type MarkdownOptions = {
  /** Read `[[Title]]` and `[[Title|words]]` as links between wiki pages. */
  wiki?: boolean;
  /** Every line break is one the writer meant (a text the owner pasted), not only one after two spaces. */
  breaks?: boolean;
};

/** The address when it is an absolute http(s) one, as the browser reads it; anything else is undefined. */
export function webAddress(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed.length > MAX_ADDRESS || !/^https?:\/\//i.test(trimmed))
    return undefined;
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

const ESCAPABLE = /[!-/:-@[-`{-~]/;
const ENTITY = /^&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]{2,8}));/;
const NAMED: Readonly<Record<string, string>> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
};
const BARE_ADDRESS = /^https?:\/\/[^\s<>[\]"']+/i;
/** What starts a part of its own; a run without any of them is copied whole. */
const SPECIAL = /[\\&`[!*_~h\n]/;

export function parseInline(
  text: string,
  options: MarkdownOptions = {},
  inLink = false,
  depth = 0,
): Inline[] {
  const out: Inline[] = [];
  // Where each bracket closes, read once when the first one is met.
  let pairs: Int32Array | undefined;
  const linkFrom = (from: number) =>
    linkAt(text, from, (pairs ??= closersOf(text)));
  // Delimiters with no closer further on: each is looked for once, so a line of only * stays cheap.
  const dead = new Set<string>();
  let plain = "";
  // The finished lines of the running text. Trimming a line's end copies it, so a line is trimmed alone, not with all
  // the ones before it.
  let lines: string[] = [];
  const flush = () => {
    const words = lines.join("") + plain;
    if (words !== "") out.push({ kind: "text", text: words });
    lines = [];
    plain = "";
  };
  const push = (part: Inline) => {
    flush();
    out.push(part);
  };
  let at = 0;
  while (at < text.length) {
    const here = text[at]!;
    if (!SPECIAL.test(here)) {
      plain += here;
      at += 1;
      continue;
    }

    if (here === "\\") {
      const next = text[at + 1];
      if (next === "\n") {
        push({ kind: "break" });
        at += 2;
      } else if (next !== undefined && ESCAPABLE.test(next)) {
        plain += next;
        at += 2;
      } else {
        plain += here;
        at += 1;
      }
      continue;
    }

    if (here === "\n") {
      const hard = options.breaks === true || plain.endsWith("  ");
      lines.push(plain.trimEnd(), hard ? "" : " ");
      plain = "";
      if (hard) push({ kind: "break" });
      at += 1;
      continue;
    }

    if (here === "&") {
      const found = ENTITY.exec(text.slice(at, at + 12));
      const character = found ? entityText(found) : undefined;
      plain += character ?? here;
      at += character === undefined ? 1 : found![0].length;
      continue;
    }

    if (here === "`") {
      const run = runLength(text, at, "`");
      const fence = "`".repeat(run);
      const end = dead.has(fence) ? -1 : closingRun(text, at + run, fence);
      if (end === -1) {
        dead.add(fence);
        plain += fence;
        at += run;
      } else {
        // The server writes a < as &lt; and puts a backslash before = and $ also in code (markdown_safety.py): in an
        // element that draws text only, the characters are shown as they were.
        const code = text
          .slice(at + run, end)
          .replace(/\n/g, " ")
          .replace(/&lt;/g, "<")
          .replace(/^\\(?==)|\\(?=\$)/g, "");
        push({
          kind: "code",
          text:
            code.startsWith(" ") && code.endsWith(" ") && code.trim() !== ""
              ? code.slice(1, -1)
              : code,
        });
        at = end + run;
      }
      continue;
    }

    if (here === "!" && text[at + 1] === "[") {
      // An image is its words: it is never fetched, so there is no part for it.
      const image = linkFrom(at + 1);
      if (image) {
        plain += image.label;
        at = image.end;
      } else {
        plain += here;
        at += 1;
      }
      continue;
    }

    if (here === "[") {
      if (options.wiki && !inLink && text[at + 1] === "[") {
        const wiki = wikiAt(text, at);
        if (wiki) {
          push({ kind: "wiki", title: wiki.title, label: wiki.label });
          at = wiki.end;
          continue;
        }
      }
      const link = inLink ? undefined : linkFrom(at);
      if (link) {
        const href = webAddress(link.address);
        const children = parseInline(link.label, options, true, depth + 1);
        // An address that is not a web address leaves the words and nothing to press.
        if (href === undefined) {
          flush();
          out.push(...children);
        } else push({ kind: "link", href, children });
        at = link.end;
      } else {
        plain += here;
        at += 1;
      }
      continue;
    }

    if (here === "h") {
      const bare =
        inLink || /[\p{L}\p{N}]/u.test(text[at - 1] ?? "")
          ? undefined
          : bareAddressAt(text, at);
      const href = bare === undefined ? undefined : webAddress(bare);
      if (bare !== undefined && href !== undefined) {
        push({ kind: "link", href, children: [{ kind: "text", text: bare }] });
        at += bare.length;
      } else {
        // What looks like an address and is none is text as a whole; its characters are not tried one by one.
        plain += bare ?? here;
        at += bare?.length ?? 1;
      }
      continue;
    }

    if (here === "*" || here === "_" || here === "~") {
      const emphasis =
        depth < MAX_DEPTH ? emphasisAt(text, at, dead) : undefined;
      if (emphasis) {
        push({
          kind: emphasis.kind,
          children: parseInline(emphasis.inner, options, inLink, depth + 1),
        });
        at = emphasis.end;
      } else {
        const run = runLength(text, at, here);
        plain += here.repeat(run);
        at += run;
      }
      continue;
    }

    plain += here;
    at += 1;
  }
  flush();
  return out;
}

function entityText(found: RegExpExecArray): string | undefined {
  const [, decimal, hex, name] = found;
  if (name !== undefined)
    return Object.hasOwn(NAMED, name) ? NAMED[name] : undefined;
  const code = decimal ? parseInt(decimal, 10) : parseInt(hex ?? "", 16);
  // Control, invisible-direction and impossible characters stay as they were written.
  if (!(code >= 0x20 && code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff))
    return undefined;
  if (
    (code >= 0x7f && code < 0xa0) ||
    (code >= 0x200b && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x206f)
  )
    return undefined;
  return String.fromCodePoint(code);
}

function runLength(text: string, from: number, character: string): number {
  let at = from;
  while (text[at] === character) at += 1;
  return at - from;
}

/** Where a run of exactly `fence` starts at or after `from`, or -1. */
function closingRun(text: string, from: number, fence: string): number {
  let at = text.indexOf(fence, from);
  while (at !== -1) {
    const run = runLength(text, at, fence[0]!);
    if (run === fence.length) return at;
    at = text.indexOf(fence, at + run);
  }
  return -1;
}

/** An address standing alone in the text, without the marks that end its sentence; undefined when there is none. */
function bareAddressAt(text: string, from: number): string | undefined {
  const run = BARE_ADDRESS.exec(text.slice(from, from + MAX_ADDRESS))?.[0];
  if (run === undefined) return undefined;
  let end = run.length;
  while (".,;:!?)*_~`".includes(run[end - 1]!)) end -= 1;
  return run.slice(0, end);
}

/** For each `[` and `(` the place of its `]` or `)`, and 0 for one that never closes or is escaped. */
function closersOf(text: string): Int32Array {
  const closers = new Int32Array(text.length);
  const square: number[] = [];
  const round: number[] = [];
  for (let at = 0; at < text.length; at += 1) {
    const here = text[at]!;
    if (here === "\\") at += 1;
    else if (here === "[") square.push(at);
    else if (here === "(") round.push(at);
    else if (here === "]" || here === ")") {
      const open = (here === "]" ? square : round).pop();
      if (open !== undefined) closers[open] = at;
    }
  }
  return closers;
}

/** `[label](address "title")` at `from`, or undefined. */
function linkAt(
  text: string,
  from: number,
  closers: Int32Array,
): { label: string; address: string; end: number } | undefined {
  const close = closers[from]!;
  if (close === 0 || close - from > MAX_LABEL || text[close + 1] !== "(")
    return undefined;
  const start = close + 2;
  const end = closers[close + 1]!;
  if (end === 0 || end - start > MAX_ADDRESS + MAX_LINK_TITLE) return undefined;
  const address = withoutTitle(text.slice(start, end).trim())
    .replace(/^<(.*)>$/, "$1")
    .replace(/\\([!-/:-@[-`{-~])/g, "$1");
  return { label: text.slice(from + 1, close), address, end: end + 1 };
}

/** `address "title"` without its title. */
function withoutTitle(inside: string): string {
  const quote = inside.at(-1);
  if (quote !== '"' && quote !== "'") return inside;
  const open = inside.lastIndexOf(quote, inside.length - 2);
  return open > 0 && /\s/.test(inside[open - 1]!)
    ? inside.slice(0, open).trimEnd()
    : inside;
}

/** `[[Title]]` or `[[Title|words]]` at `from`, or undefined. */
function wikiAt(
  text: string,
  from: number,
): { title: string; label: string; end: number } | undefined {
  // Looked for within a title's length only, so a text of nothing but [ stays cheap.
  const length = text.slice(from + 2, from + MAX_TITLE).indexOf("]]");
  if (length === -1) return undefined;
  const end = from + 2 + length;
  const inside = text.slice(from + 2, end);
  if (/[[\]\n]/.test(inside)) return undefined;
  const bar = inside.indexOf("|");
  const target = (bar === -1 ? inside : inside.slice(0, bar)).trim();
  // `[[Title#Heading]]` leads to the page.
  const title = target.split("#")[0]!.trim();
  const label = bar === -1 ? target : inside.slice(bar + 1).trim();
  return title === ""
    ? undefined
    : { title, label: label === "" ? title : label, end: end + 2 };
}

/** Emphasis at `from`: `**strong**`, `__strong__`, `*em*`, `_em_` or `~~struck~~`, or undefined. */
function emphasisAt(
  text: string,
  from: number,
  dead: Set<string>,
): { kind: "em" | "strong" | "del"; inner: string; end: number } | undefined {
  const character = text[from]!;
  const run = runLength(text, from, character);
  const size = character === "~" ? 2 : run >= 2 ? 2 : 1;
  if (run < size || run > 3) return undefined;
  const mark = character.repeat(size);
  const after = text[from + size];
  if (after === undefined || /\s/.test(after) || dead.has(mark))
    return undefined;
  // An underscore inside a word (a file name) is a letter, not emphasis.
  if (character === "_" && /[\p{L}\p{N}]/u.test(text[from - 1] ?? ""))
    return undefined;
  let end = text.indexOf(mark, from + size);
  while (end !== -1) {
    const before = text[end - 1]!;
    const run = runLength(text, end, character);
    const next = text[end + run] ?? "";
    const closes =
      !/\s/.test(before) &&
      before !== "\\" &&
      (size === 2 || run !== 2) &&
      !(character === "_" && /[\p{L}\p{N}]/u.test(next));
    if (closes) {
      // `***both***`: the strong part closes on the last two of the three.
      const close = size === 2 && run === 3 ? end + 1 : end;
      return {
        kind: character === "~" ? "del" : size === 2 ? "strong" : "em",
        inner: text.slice(from + size, close),
        end: close + size,
      };
    }
    end = text.indexOf(mark, end + run);
  }
  dead.add(mark);
  return undefined;
}
