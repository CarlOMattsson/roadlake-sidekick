/**
 * The source of a matter and what the room covers (plan-kommunikation-komplett §2.4, §2.5; ADR-015 §2). Pure functions,
 * no React.
 *
 * Coverage answers one question: which sources has Claude looked at lately. A source with no review is "not checked",
 * never silently fine, and a review older than a day is old.
 */
import { ownerDateFormat } from "../mcp-apps/app-timezone";
import { workDate } from "../mcp-apps/ui/due";
import { webAddress } from "../library-app/markdown-inline";
import type { ItemRow, Review, SourceKind } from "./transport";

const DAY_MS = 24 * 60 * 60 * 1000;

/** A moment in the owner's clock as the family says a day, with its time: "idag 08:12", "tors 10 dec 14:30". */
export function momentText(
  value: string,
  locale: string,
  now: Date = new Date(),
): string {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return "";
  const time = ownerDateFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(at);
  return `${workDate(value, now, locale, { inline: true })} ${time}`;
}

/**
 * The link of a pointer (a matter's, or the message a reply answers), when it may be opened: an https address. The server has already held it to its
 * provider's own hosts (references/domain.py); anything else here is no link at all.
 */
export function sourceUrl(
  reference: { url: string | null } | null | undefined,
): URL | null {
  const address = reference?.url ? webAddress(reference.url) : undefined;
  return address?.startsWith("https:") ? new URL(address) : null;
}

/** One source the room knows of: checked within a day, checked earlier, or never (`review` is then absent). */
export type Covered = {
  kind: SourceKind;
  account: string | null;
  state: "never" | "old" | "fresh";
  review?: Review;
};

const ORDER = { never: 0, old: 1, fresh: 2 } as const;

/**
 * The sources of the latest reviews and of the matters held, the ones that need a look first: not checked, checked more
 * than a day ago, then the checked ones. A matter's source counts as reviewed when a review names the same account, or
 * when either of them names none.
 */
export function coverageOf(
  reviews: readonly Review[],
  rows: readonly Pick<ItemRow, "source_kind" | "account_label">[],
  now: Date = new Date(),
): Covered[] {
  const found: Covered[] = reviews.map((review) => ({
    kind: review.source_kind,
    account: review.account_label,
    state:
      now.getTime() - Date.parse(review.started_at) <= DAY_MS ? "fresh" : "old",
    review,
  }));
  for (const { source_kind: kind, account_label: account } of rows) {
    if (kind === "manual") continue;
    const known = found.some(
      (one) =>
        one.kind === kind &&
        (one.account === account ||
          account === null ||
          (one.review !== undefined && one.account === null)),
    );
    if (!known) found.push({ kind, account, state: "never" });
  }
  return found.sort((a, b) => ORDER[a.state] - ORDER[b.state]);
}

/** Whether a matter was checked in a review newer than the ones held: the coverage line is then out of date. */
export function checkedSince(
  reviews: readonly Review[],
  rows: readonly Pick<ItemRow, "source_kind" | "last_checked_at">[],
): boolean {
  return rows.some((row) => {
    if (!row.last_checked_at) return false;
    const checked = Date.parse(row.last_checked_at);
    return !reviews.some(
      (review) =>
        review.source_kind === row.source_kind &&
        Date.parse(review.started_at) >= checked,
    );
  });
}
