import { useMemo } from "react";

import type { ServerDraft } from "./server-draft";
import type { CommunicationsLabels } from "./labels";
import { differs, wordDiff, type DiffSegment } from "./word-diff";

/** Whether two runs meet without a space between them: a removed run and an added one are then kept apart. */
const abut = (before: string, after: string) =>
  !/\s$/.test(before) && !/^\s/.test(after);

function Segments({
  segments,
  labels,
}: {
  segments: readonly DiffSegment[];
  labels: CommunicationsLabels;
}) {
  return (
    <>
      {segments.map((segment, at) => {
        const previous = segments[at - 1];
        const gap =
          previous !== undefined &&
          previous.kind !== "same" &&
          segment.kind !== "same" &&
          abut(previous.text, segment.text)
            ? " "
            : null;
        return segment.kind === "same" ? (
          <span key={at}>{segment.text}</span>
        ) : segment.kind === "del" ? (
          <del key={at} className="comm-diff__del">
            <span className="comm-hidden">{labels.diffRemoved} </span>
            {segment.text}
          </del>
        ) : (
          <span key={at}>
            {gap}
            <ins className="comm-diff__ins">
              <span className="comm-hidden">{labels.diffAdded} </span>
              {segment.text}
            </ins>
          </span>
        );
      })}
    </>
  );
}

/**
 * Claude's version of a draft the owner has also changed, as it stands beside the owner's text in a conflict (design
 * 2.5): Claude's text on the draft's surface, with the difference in it word by word. What the owner wrote and Claude
 * took out is struck through, what Claude added is underlined; the words that mark a change are also spoken (hidden
 * text), so neither colour nor line is the only cue. The destination is shown only when Claude changed it. Plain text.
 */
export function DraftDiff({
  labels,
  mine,
  theirs,
}: {
  labels: CommunicationsLabels;
  mine: { body: string; label: string };
  theirs: ServerDraft;
}) {
  const body = useMemo(
    () => wordDiff(mine.body, theirs.body),
    [mine.body, theirs.body],
  );
  const destination = useMemo(
    () => wordDiff(mine.label.trim(), theirs.label.trim()),
    [mine.label, theirs.label],
  );
  return (
    <div className="comm-diff comm-paper">
      {differs(destination) ? (
        <p className="comm-diff__line">
          <span className="comm-diff__tag">{labels.destination}</span>{" "}
          <Segments segments={destination} labels={labels} />
        </p>
      ) : null}
      <p className="comm-diff__text">
        <Segments segments={body} labels={labels} />
      </p>
    </div>
  );
}
