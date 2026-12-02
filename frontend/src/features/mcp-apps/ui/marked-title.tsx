import type { ReactNode } from "react";
import { PriorityMark, type RowPriorityTier } from "./priority-mark";

/**
 * A row's title with the top-priority mark in front of it. The mark and the title share one wrapper so a title that clamps
 * (`-webkit-line-clamp`, which blockifies each direct child) keeps the dot on the title's first line. A row with no
 * mark gets its title back untouched: no extra element, no change to its layout.
 */
export function MarkedTitle({
  tier,
  locale,
  children,
}: {
  tier: RowPriorityTier;
  locale: string;
  children: ReactNode;
}) {
  if (tier !== "top") return <>{children}</>;
  return (
    <span>
      <PriorityMark tier={tier} locale={locale} />
      {children}
    </span>
  );
}
