import { useEffect, useRef, type ReactNode, type RefObject } from "react";

import { buttonClass } from "../../mcp-apps/ui/button";
import { KeyScope } from "../../mcp-apps/ui/key-scope";
import { revealClear } from "../../mcp-apps/ui/reveal";
import { ErrorNotice, Skeleton } from "../../mcp-apps/ui/states";
import { useViewPicker } from "../../mcp-apps/ui/view-picker";
import type { TriageLabels } from "./triage-labels";
import {
  leftIn,
  nextSection,
  sectionKey,
  type SectionKey,
} from "./triage-model";
import {
  heldPage,
  overviewOf,
  tallyOf,
  type TriageState,
} from "./triage-state";
import type { TriageRow, TriageTally } from "./triage-transport";

export type TriageLayout = "narrow" | "wide";

/** A chapter's name, with its part when it was cut in several. */
function chapterName(
  tally: TriageTally,
  chapters: readonly TriageTally[],
  t: TriageLabels,
): string {
  const parts = chapters.filter((one) => one.chapter === tally.chapter).length;
  const name = t.chapter[tally.chapter];
  return parts > 1 ? `${name}, ${t.part(tally.part, parts)}` : name;
}

const leftText = (tally: TriageTally, t: TriageLabels) =>
  leftIn(tally) > 0
    ? t.left(leftIn(tally))
    : tally.proposed > 0
      ? t.stuck(tally.proposed)
      : t.allDecided;

/**
 * The chapters of a review: in a wide view a rail beside the rows, in a narrow one a picker over them. One chapter part is shown
 * at a time, with its name, what its rows have in common, the rows, and at the foot the way on.
 */
export function Chapters({
  state,
  labels: t,
  layout,
  list,
  onGo,
  onRetry,
  renderRow,
  headActions,
  note,
  panel,
  end,
}: {
  state: TriageState;
  labels: TriageLabels;
  layout: TriageLayout;
  list: RefObject<HTMLUListElement | null>;
  onGo: (key: SectionKey, focus: boolean) => void;
  onRetry: () => void;
  renderRow: (row: TriageRow) => ReactNode;
  /** What can be done with the chapter as a whole, at the end of its head. */
  headActions?: ReactNode;
  /** Something to be told of the chapter as a whole, under its head. */
  note?: ReactNode;
  /** Stands in place of the chapter's name and rows while its group is looked at; it is given the name to say. */
  panel?: (chapter: string) => ReactNode;
  /** The way on when nothing in any chapter is left to decide. */
  end: ReactNode;
}) {
  const foot = useRef<HTMLElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const chapters = overviewOf(state)?.chapters ?? [];
  const tally = tallyOf(state);
  const picker = useViewPicker<SectionKey>({
    label: t.chapters,
    options: chapters.map((one) => ({
      value: sectionKey(one),
      label: `${chapterName(one, chapters, t)} · ${leftText(one, t)}`,
    })),
    value: state.section,
    onChange: (key) => onGo(key, false),
    shown: layout === "narrow",
    className: "triage-picker",
  });

  // The focus follows a decision, a key and a finished chapter; never a read that changed something by itself.
  const { n, target } = state.focus;
  const seen = useRef(n);
  const { currentId } = state;
  useEffect(() => {
    if (seen.current === n) return;
    seen.current = n;
    const row = [...(list.current?.children ?? [])].find(
      (one) => (one as HTMLElement).dataset.triageRow === currentId,
    );
    const toggle = row?.querySelector<HTMLElement>("[data-triage-toggle]");
    const element =
      target === "foot"
        ? foot.current?.querySelector<HTMLElement>("button")
        : target === "group"
          ? // The way into the group may be gone with it: the row the review stands on is next.
            (pane.current?.querySelector<HTMLElement>("[data-triage-group]") ??
            toggle)
          : toggle;
    if (!element) return;
    element.focus({ preventScroll: true });
    // jsdom has no scrollIntoView; a real WebView does.
    (target === "row" ? row : element)?.scrollIntoView?.({ block: "nearest" });
    revealClear(element);
  }, [n, target, currentId, list]);

  if (!tally) return null;
  const rows = heldPage(state)?.page.rows;
  const left = leftIn(tally);
  const next = nextSection(chapters, state.section);
  const name = chapterName(tally, chapters, t);
  return (
    <div className="triage-panes">
      {layout === "wide" ? (
        <nav aria-label={t.chapters} className="triage-rail">
          <KeyScope roving className="triage-rail__list">
            {chapters.map((one) => {
              const key = sectionKey(one);
              const shown = key === state.section;
              return (
                <button
                  key={key}
                  type="button"
                  className="triage-rail__item"
                  aria-current={shown || undefined}
                  tabIndex={shown ? 0 : -1}
                  onClick={() => onGo(key, false)}
                >
                  <span>{chapterName(one, chapters, t)}</span>
                  <span className="triage-quiet">{leftText(one, t)}</span>
                </button>
              );
            })}
          </KeyScope>
        </nav>
      ) : (
        <div className="triage-pick">
          {picker.button}
          {picker.menu}
        </div>
      )}
      <div ref={pane} className="triage-chapter">
        {panel ? (
          panel(name)
        ) : (
          <>
            <header className="triage-chapter__head">
              <div>
                <h3
                  className={layout === "narrow" ? "work-visually-hidden" : ""}
                >
                  {name}
                </h3>
                <p className="triage-quiet">{t.chapterAbout[tally.chapter]}</p>
              </div>
              {headActions}
            </header>
            {note}
            {state.pageFailure !== undefined && !rows ? (
              <ErrorNotice
                locale={t.dateLocale}
                subject="work:triage"
                cause={state.pageFailure}
                onRetry={onRetry}
              />
            ) : !rows ? (
              <Skeleton />
            ) : rows.length === 0 ? (
              <p className="triage-quiet">{t.emptyChapter}</p>
            ) : (
              <ul ref={list} className="triage-list" aria-label={name}>
                {rows.map(renderRow)}
              </ul>
            )}
            {rows && left === 0 ? (
              <footer ref={foot} className="triage-foot">
                {next ? (
                  <>
                    <p>
                      <strong>{t.chapterDone}</strong>
                      {tally.stale > 0 ? (
                        <span className="triage-quiet">
                          {t.chapterStuck(tally.stale)}
                        </span>
                      ) : null}
                    </p>
                    <button
                      type="button"
                      className={buttonClass("primary")}
                      onClick={() => onGo(sectionKey(next), true)}
                    >
                      {t.goTo(chapterName(next, chapters, t), leftIn(next))}
                    </button>
                  </>
                ) : (
                  end
                )}
              </footer>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
