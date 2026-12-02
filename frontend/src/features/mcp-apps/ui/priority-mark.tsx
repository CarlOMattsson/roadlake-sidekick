import "./priority-mark.css";

/** The derived priority tier a Task row carries (`priority_tier`); null or absent when no priority reaches it. */
export type RowPriorityTier =
  "top" | "important" | "not_now" | null | undefined;

const WORDS = { sv: "Viktigast", en: "Top" } as const;

/**
 * The mark of a Task that one of the owner's top priorities reaches (issue #62, design §6.1 phase 2): a small filled
 * dot before the title, said as "Viktigast" to a screen reader. Only `top` is marked; `important` and `not_now` draw
 * nothing, so there is one signal and not three.
 */
export function PriorityMark({
  tier,
  locale,
}: {
  tier: RowPriorityTier;
  locale: string;
}) {
  if (tier !== "top") return null;
  return (
    <span className="sk-prio-mark">
      <span className="sk-prio-mark__dot" aria-hidden="true" />
      <span className="sk-prio-mark__text">
        {locale.startsWith("en") ? WORDS.en : WORDS.sv}
      </span>
    </span>
  );
}
