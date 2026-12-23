import { ChevronDownIcon } from "../mcp-apps/ui/icons";
import type { FileChange } from "./file-change";
import { fileKind, fileSize, nameParts, shortName } from "./file-text";
import type { CommunicationsLabels } from "./labels";
import type { Attachment } from "./transport";

/** With more files than this the list says how to get past it, straight to the buttons. */
const MANY = 4;

type Mark = "added" | "replaced" | "removed";

/**
 * A file's name with its ending last whatever way the letters run: the name and the ending are kept apart, each with its
 * own direction, in a line that runs left to right.
 */
function Name({ name }: { name: string }) {
  const { stem, ending } = nameParts(name);
  return (
    <span dir="ltr" className="comm-file__name">
      <bdi>{stem}</bdi>
      {ending ? (
        <bdi dir="ltr" className="comm-file__ending">
          {ending}
        </bdi>
      ) : null}
    </span>
  );
}

/** One file: its name (a long one shortened, the whole one a tap away), then what it says it is and its size. */
function FileRow({
  name,
  shown,
  facts,
  mark,
  labels,
}: {
  name: string;
  shown: string;
  facts?: string;
  mark?: Mark;
  labels: CommunicationsLabels;
}) {
  const t = labels.files;
  return (
    <li className="comm-file" data-file="" data-mark={mark}>
      {mark ? <span className="comm-letter__mark">{t.marks[mark]}</span> : null}
      {mark === "removed" ? (
        <del>
          <Name name={shown} />
        </del>
      ) : shown === name ? (
        <Name name={name} />
      ) : (
        <details className="comm-file__more">
          <summary>
            <Name name={shown} />
            <span className="comm-hidden">{t.wholeName}</span>
            <ChevronDownIcon size={16} />
          </summary>
          <span className="comm-file__whole" data-whole-name="">
            <Name name={name} />
          </span>
        </details>
      )}
      {facts ? <span className="comm-file__facts">{facts}</span> : null}
    </li>
  );
}

/**
 * The files that go with a reply (ADR-015), all of them, in the letter after its text: an approval covers each one's name,
 * type, size and checksum. The details are Claude's, and Sidekick has not seen the files: that is said once, under the
 * list, as is what a missing checksum means. Files a change added or replaced are marked, and one it removed stands struck
 * through after those that go along. Nothing is drawn for a reply without files, erased ones included.
 */
export function DraftFiles({
  files,
  labels,
  changed = null,
  marked = false,
  onSkip,
}: {
  files: readonly Attachment[];
  labels: CommunicationsLabels;
  /** What a change did to them, when known (`fileChange`). */
  changed?: FileChange | null;
  /** The files changed since the owner looked: the heading says so, as the letter's rows do. */
  marked?: boolean;
  /** Goes past the list to the owner's buttons. */
  onSkip?: () => void;
}) {
  const t = labels.files;
  const removed = changed?.removed ?? [];
  if (files.length + removed.length === 0) return null;
  const lacking = files.filter((file) => file.sha256 === null).length;
  const short = files.map((file) => shortName(file.file_name));
  // Two names that would read the same once shortened are both shown whole.
  const shown = files.map((file, at) =>
    short.filter((one) => one === short[at]).length > 1
      ? file.file_name
      : (short[at] ?? file.file_name),
  );
  const markOf = (name: string): Mark | undefined =>
    changed?.added.includes(name)
      ? "added"
      : changed?.replaced.includes(name)
        ? "replaced"
        : undefined;
  return (
    <div className="comm-files">
      <div className="comm-files__head">
        <h4 className="comm-files__title">
          {t.heading(files.length)}
          {marked ? (
            <span className="comm-letter__changed">
              {` · ${labels.approval.changedMark}`}
            </span>
          ) : null}
        </h4>
        {onSkip && files.length > MANY ? (
          <button
            type="button"
            className="sk-btn sk-btn--quiet sk-btn--compact"
            onClick={onSkip}
          >
            {t.toDecision}
          </button>
        ) : null}
      </div>
      <ul className="comm-files__list" aria-label={t.heading(files.length)}>
        {files.map((file, at) => (
          <FileRow
            key={at}
            name={file.file_name}
            shown={shown[at] ?? file.file_name}
            mark={markOf(file.file_name)}
            facts={[
              fileKind(file.media_type, t),
              fileSize(file.size_bytes, labels.dateLocale),
              ...(file.sha256 === null && lacking < files.length
                ? [t.noChecksum]
                : []),
            ].join(" · ")}
            labels={labels}
          />
        ))}
        {removed.map((name, at) => (
          <FileRow
            key={`removed-${at}`}
            name={name}
            shown={shortName(name)}
            mark="removed"
            labels={labels}
          />
        ))}
      </ul>
      {files.length > 0 ? (
        <p className="comm-hint">{t.unseen(files.length)}</p>
      ) : null}
      {lacking > 0 ? <p className="comm-hint">{t.noChecksums}</p> : null}
    </div>
  );
}
