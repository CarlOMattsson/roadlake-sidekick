/**
 * How much of each part of a letter has been in view, in pixels from the part's own top. Pure bookkeeping: what counts as
 * in view is measured in use-read-through.ts.
 */
type Span = readonly [from: number, to: number];

/** Layout rounds to fractions of a pixel: nothing smaller than this is a gap. */
const SLACK = 1;

/** `spans` (sorted, apart from each other) with `next` taken in. */
function withSpan(spans: readonly Span[], next: Span): Span[] {
  let [from, to] = next;
  const apart: Span[] = [];
  for (const span of spans) {
    if (span[1] < from - SLACK || span[0] > to + SLACK) apart.push(span);
    else {
      from = Math.min(from, span[0]);
      to = Math.max(to, span[1]);
    }
  }
  return [...apart, [from, to] as const].sort((a, b) => a[0] - b[0]);
}

export class ReadCoverage<Part extends object> {
  private readonly whole = new WeakSet<Part>();
  private readonly partly = new WeakMap<
    Part,
    { height: number; spans: Span[] }
  >();

  /** The part, `height` tall, has been in view from `from` to `to`. A part that is not drawn (no height) is not seen. */
  see(part: Part, height: number, from: number, to: number): void {
    const span: Span = [Math.max(0, from), Math.min(height, to)];
    if (height <= 0 || span[1] <= span[0] || this.whole.has(part)) return;
    const held = this.partly.get(part);
    // Another height is another layout: what was seen of the old one says nothing about where the lines stand now.
    const spans = withSpan(held?.height === height ? held.spans : [], span);
    this.partly.set(part, { height, spans });
    if (this.gap(part) === undefined) this.whole.add(part);
  }

  /** Where the first piece that has not been in view starts; undefined when all of the part has been. */
  gap(part: Part): number | undefined {
    if (this.whole.has(part)) return undefined;
    const held = this.partly.get(part);
    const first = held?.spans[0];
    if (!held || !first || first[0] > SLACK) return 0;
    return first[1] >= held.height - SLACK ? undefined : first[1];
  }
}
