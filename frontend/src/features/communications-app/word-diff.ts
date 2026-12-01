/**
 * A word-level difference between two texts, for the draft conflict: what the owner wrote against what Claude wrote.
 * Pure, no React. The texts are split into words, each with the space that follows it (so a shared space never
 * anchors two different words); the longest common run of
 * tokens is kept, the rest is `del` (only in the first text) or `ins` (only in the second). Segments of one kind that
 * follow each other are joined, so the view draws a few runs and not a span per word.
 */
export type DiffKind = "same" | "del" | "ins";
export type DiffSegment = { kind: DiffKind; text: string };

/** Above this many table cells the exact walk is skipped: a 10 000 character draft stays well under it. */
const MAX_CELLS = 4_000_000;

const tokens = (text: string): string[] => text.match(/\S+\s*|\s+/g) ?? [];

function push(into: DiffSegment[], kind: DiffKind, text: string) {
  if (text === "") return;
  const last = into[into.length - 1];
  if (last?.kind === kind) last.text += text;
  else into.push({ kind, text });
}

/** The segments that turn `mine` into `theirs`: `del` is only in mine, `ins` only in theirs. */
export function wordDiff(mine: string, theirs: string): DiffSegment[] {
  const a = tokens(mine);
  const b = tokens(theirs);
  const out: DiffSegment[] = [];

  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail += 1;
  push(out, "same", a.slice(0, head).join(""));

  const middleA = a.slice(head, a.length - tail);
  const middleB = b.slice(head, b.length - tail);
  const rows = middleA.length + 1;
  const cols = middleB.length + 1;
  if (middleA.length === 0 || middleB.length === 0 || rows * cols > MAX_CELLS) {
    push(out, "del", middleA.join(""));
    push(out, "ins", middleB.join(""));
  } else {
    // lengths[i][j]: the longest common run of middleA[i..] and middleB[j..].
    const lengths = Array.from({ length: rows }, () => new Uint16Array(cols));
    for (let i = rows - 2; i >= 0; i -= 1)
      for (let j = cols - 2; j >= 0; j -= 1)
        lengths[i]![j] =
          middleA[i] === middleB[j]
            ? lengths[i + 1]![j + 1]! + 1
            : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!);
    let i = 0;
    let j = 0;
    while (i < middleA.length && j < middleB.length) {
      if (middleA[i] === middleB[j]) {
        push(out, "same", middleA[i]!);
        i += 1;
        j += 1;
      } else if (lengths[i + 1]![j]! >= lengths[i]![j + 1]!) {
        push(out, "del", middleA[i]!);
        i += 1;
      } else {
        push(out, "ins", middleB[j]!);
        j += 1;
      }
    }
    push(out, "del", middleA.slice(i).join(""));
    push(out, "ins", middleB.slice(j).join(""));
  }
  push(out, "same", a.slice(a.length - tail).join(""));
  return out;
}

/** Whether the two texts differ at all. */
export function differs(segments: readonly DiffSegment[]): boolean {
  return segments.some((segment) => segment.kind !== "same");
}
