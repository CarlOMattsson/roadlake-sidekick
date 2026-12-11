/**
 * The library's Markdown, read into a small tree of known parts (markdown-view.tsx draws it as React elements). The
 * text comes from pages other people wrote, so this is an allowlist: what is not one of the parts below stays the text
 * it was. There is no HTML part and no image part: a tag is shown as its own characters, and an image as its words.
 * An address is kept only when it is an absolute http or https one (`webAddress`).
 *
 * Read: headings, paragraphs, quotes, lists, tables, rules and fenced code; emphasis, strong, struck text, code, links,
 * bare addresses, and `[[Title]]` where the caller asks for it (a wiki page). The server has already made the text
 * inert (library/domain/markdown_safety.py); nothing here relies on that.
 *
 * Every loop is bounded: nesting stops at MAX_DEPTH, a link's label at MAX_LABEL, a delimiter with no closer is
 * looked for once, and a text draws at most MAX_CELLS table cells. The work grows with the text's length, never with
 * its square: no pattern here may try a run of spaces again from each of them.
 */
import {
  MAX_DEPTH,
  parseInline,
  type Inline,
  type MarkdownOptions,
} from "./markdown-inline";

export type Block =
  | { kind: "heading"; level: number; children: Inline[] }
  | { kind: "paragraph"; children: Inline[] }
  | { kind: "code"; text: string }
  | { kind: "quote"; blocks: Block[] }
  | { kind: "list"; ordered: boolean; start: number; items: Block[][] }
  | { kind: "table"; head: Inline[][]; rows: Inline[][][] }
  | { kind: "rule" };

/**
 * Table cells drawn of one text. A short row is as wide as the table's head, so a few characters a row could ask for
 * thousands of cells; the rows past this stay the text they were.
 */
const MAX_CELLS = 5000;

/** What is left of a text's bounds, shared by every part of it. */
type Budget = { cells: number };

// --- Blocks -----------------------------------------------------------------------------------------------------------

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;
const RULE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:[ \t]+|$)/;
const TABLE_RULE = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?$/;

const isBlank = (line: string) => line.trim() === "";
const indentOf = (line: string) =>
  line.length - line.replace(/^[ \t]+/, "").length;

/** A line that starts another part, so it ends the paragraph above it. */
function startsBlock(line: string): boolean {
  return (
    FENCE.test(line) ||
    HEADING.test(line) ||
    RULE.test(line) ||
    QUOTE.test(line) ||
    ITEM.test(line)
  );
}

export function parseMarkdown(
  text: string,
  options: MarkdownOptions = {},
): Block[] {
  return blocksOf(text.replace(/\r\n?/g, "\n").split("\n"), options, 0, {
    cells: MAX_CELLS,
  });
}

function blocksOf(
  lines: readonly string[],
  options: MarkdownOptions,
  depth: number,
  budget: Budget,
): Block[] {
  const blocks: Block[] = [];
  const inline = (text: string) => parseInline(text, options);
  let at = 0;
  while (at < lines.length) {
    const line = lines[at]!;
    if (isBlank(line)) {
      at += 1;
      continue;
    }

    const fence = FENCE.exec(line)?.[1];
    if (fence !== undefined) {
      const body: string[] = [];
      at += 1;
      while (at < lines.length && !closesFence(lines[at]!, fence)) {
        body.push(lines[at]!);
        at += 1;
      }
      at += 1;
      blocks.push({ kind: "code", text: body.join("\n") });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      const words = withoutClosingMarks((heading[2] ?? "").trim());
      if (words !== "")
        blocks.push({
          kind: "heading",
          level: heading[1]!.length,
          children: inline(words),
        });
      at += 1;
      continue;
    }

    if (RULE.test(line)) {
      blocks.push({ kind: "rule" });
      at += 1;
      continue;
    }

    if (depth < MAX_DEPTH && QUOTE.test(line)) {
      const body: string[] = [];
      while (
        at < lines.length &&
        (QUOTE.test(lines[at]!) ||
          (!isBlank(lines[at]!) && !startsBlock(lines[at]!)))
      ) {
        body.push(lines[at]!.replace(QUOTE, ""));
        at += 1;
      }
      blocks.push({
        kind: "quote",
        blocks: blocksOf(body, options, depth + 1, budget),
      });
      continue;
    }

    if (depth < MAX_DEPTH && ITEM.test(line)) {
      const read = readList(lines, at, options, depth, budget);
      blocks.push(read.block);
      at = read.next;
      continue;
    }

    const head = tableHead(line, lines[at + 1]);
    if (head && head.length <= budget.cells) {
      const rows: Inline[][][] = [];
      budget.cells -= head.length;
      at += 2;
      while (
        at < lines.length &&
        head.length <= budget.cells &&
        !isBlank(lines[at]!) &&
        lines[at]!.includes("|")
      ) {
        const cells = cellsOf(lines[at]!);
        rows.push(head.map((_, column) => inline(cells[column] ?? "")));
        budget.cells -= head.length;
        at += 1;
      }
      blocks.push({ kind: "table", head: head.map(inline), rows });
      continue;
    }

    // A paragraph: every line until a blank one or the start of another part. A line of = or - under it makes it a
    // heading. At the nesting limit its first line may look like a part of its own and is still text.
    const words = [line];
    at += 1;
    let level = 0;
    while (at < lines.length && !isBlank(lines[at]!)) {
      const under = /^ {0,3}(=+|-+)[ \t]*$/.exec(lines[at]!)?.[1];
      if (under !== undefined) {
        level = under.startsWith("=") ? 1 : 2;
        at += 1;
        break;
      }
      if (startsBlock(lines[at]!)) break;
      words.push(lines[at]!);
      at += 1;
    }
    const children = inline(words.map((part) => part.trimStart()).join("\n"));
    blocks.push(
      level > 0
        ? { kind: "heading", level, children }
        : { kind: "paragraph", children },
    );
  }
  return blocks;
}

/** The cells of a table's first line when the line under it makes it one. */
function tableHead(
  line: string,
  under: string | undefined,
): string[] | undefined {
  if (!line.includes("|") || !under?.includes("-") || !TABLE_RULE.test(under))
    return undefined;
  const head = cellsOf(line);
  return head.length === cellsOf(under).length ? head : undefined;
}

/** `Title ##` is "Title"; the # of `C#` is the title's own. */
function withoutClosingMarks(title: string): string {
  let end = title.length;
  while (title[end - 1] === "#") end -= 1;
  const closes = end === 0 || title[end - 1] === " " || title[end - 1] === "\t";
  return closes ? title.slice(0, end).trimEnd() : title;
}

function closesFence(line: string, fence: string): boolean {
  const run = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
  return run !== undefined && run[0] === fence[0] && run.length >= fence.length;
}

/** The list that starts at `from`: its items, each with the lines that stand further in than its marker. */
function readList(
  lines: readonly string[],
  from: number,
  options: MarkdownOptions,
  depth: number,
  budget: Budget,
): { block: Block; next: number } {
  const first = ITEM.exec(lines[from]!)!;
  const base = first[1]!.length;
  const ordered = /\d/.test(first[2]!);
  const items: Block[][] = [];
  let at = from;
  while (at < lines.length) {
    const marker = ITEM.exec(lines[at]!);
    if (
      !marker ||
      RULE.test(lines[at]!) ||
      /\d/.test(marker[2]!) !== ordered ||
      marker[1]!.length > base + 1 ||
      marker[1]!.length < base
    )
      break;
    const inner = marker[1]!.length + 1;
    const body = [lines[at]!.slice(marker[0].length)];
    at += 1;
    while (at < lines.length) {
      const line = lines[at]!;
      if (isBlank(line)) {
        // A blank line stays in the item only when what follows stands further in.
        const after = lines[at + 1];
        if (after === undefined || isBlank(after) || indentOf(after) < inner)
          break;
        body.push("");
      } else if (indentOf(line) >= inner && indentOf(line) > base) {
        body.push(line.slice(Math.min(indentOf(line), marker[0].length)));
      } else if (
        !startsBlock(line) &&
        body.length > 0 &&
        !isBlank(body.at(-1)!)
      ) {
        body.push(line.trimStart());
      } else break;
      at += 1;
    }
    items.push(blocksOf(body, options, depth + 1, budget));
    // One blank line between two items of the same list does not end it.
    if (
      at + 1 < lines.length &&
      isBlank(lines[at]!) &&
      ITEM.test(lines[at + 1]!)
    )
      at += 1;
  }
  return {
    block: {
      kind: "list",
      ordered,
      start: ordered ? parseInt(first[2]!, 10) : 1,
      items,
    },
    next: at,
  };
}

/** The cells of a table line; `\|` is a bar in a cell. */
function cellsOf(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  const body = line
    .trim()
    .replace(/^\|/, "")
    .replace(/(^|[^\\])\|$/, "$1");
  for (let at = 0; at < body.length; at += 1) {
    if (body[at] === "\\" && body[at + 1] === "|") {
      cell += "|";
      at += 1;
    } else if (body[at] === "|") {
      cells.push(cell.trim());
      cell = "";
    } else cell += body[at];
  }
  cells.push(cell.trim());
  return cells;
}
