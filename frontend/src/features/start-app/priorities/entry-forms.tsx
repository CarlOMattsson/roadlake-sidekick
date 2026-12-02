/**
 * The card's forms (design §6.1 with the owner's links of #62): adding an entry in a tier, adding one that arrives with
 * a link from a record elsewhere ("Gör till prioritering"), and editing an entry in place. Each sends one call when the
 * owner adds or saves; the links travel with it.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import type { PriorityPrefill } from "../../mcp-apps/priority-prefill";
import { CreateField } from "../../mcp-apps/ui/create-field";
import { CloseIcon } from "../../mcp-apps/ui/icons";
import { Segmented } from "../../mcp-apps/ui/segmented";
import type { PrioritiesLabels } from "./labels";
import { LinkLine } from "./link-line";
import type { LinkSearch } from "./link-search";
import {
  NOTE_MAX,
  TIERS,
  TITLE_MAX,
  cleanTitle,
  draftOf,
  isFull,
  linksOf,
  relinkChange,
  rewordChange,
  tierTakes,
  type DraftLink,
  type PrioritiesBoard,
  type PriorityChange,
  type PriorityEntry,
  type PriorityTier,
} from "./model";

/** What the forms need of the card: the labels, the write, whether one runs, and the link search. */
export type FormEnv = {
  t: PrioritiesLabels;
  send: (
    changes: PriorityChange[],
    at: string,
    tier?: PriorityTier,
  ) => Promise<boolean>;
  busy?: string;
  searchLinks?: LinkSearch;
};

const refsOf = (links: readonly DraftLink[]) =>
  links.map((link) => ({ kind: link.kind, id: link.id }));

/**
 * Adding an entry: the family's create field (Enter or + adds, × or Escape closes) and the links under it. The field
 * stays open after an add, empty and without links, so several can be typed in a row.
 */
export function AddComposer({
  tier,
  env,
  at,
  initialTitle,
  initialLinks,
  onAdded,
  onLinks,
  closeElsewhere,
  onClose,
}: {
  tier: PriorityTier;
  env: FormEnv;
  /** Where the write is started, for the card's busy and problem lines. */
  at: string;
  initialTitle?: string;
  initialLinks?: DraftLink[];
  onAdded?: (title: string) => void;
  /** Told the links as they change, so a caller can offer only the tiers that take them. */
  onLinks?: (links: DraftLink[]) => void;
  /** The caller's block has its own ×: the field keeps + in its square. */
  closeElsewhere?: boolean;
  onClose: () => void;
}) {
  const { t } = env;
  const [links, keepLinks] = useState<DraftLink[]>(initialLinks ?? []);
  const setLinks = (next: DraftLink[]) => {
    keepLinks(next);
    onLinks?.(next);
  };
  const tierName = t.tiers[tier];
  return (
    <div className="prio-compose">
      <CreateField
        label={t.addTo(tierName)}
        placeholder={t.addPlaceholder}
        closeLabel={t.close}
        addLabel={t.add}
        errorLabel={t.writeFailed}
        initialText={initialTitle}
        closeElsewhere={closeElsewhere}
        onCreate={(text) => {
          const title = cleanTitle(text);
          if (!title) return false;
          return env
            .send(
              [
                {
                  op: "add",
                  tier,
                  title,
                  ...(links.length > 0 ? { links: refsOf(links) } : {}),
                },
              ],
              at,
              tier,
            )
            .then((done) => {
              if (done) {
                setLinks([]);
                onAdded?.(title);
              }
              return done;
            });
        }}
        onClose={onClose}
      />
      <LinkLine
        links={links}
        t={t}
        search={env.searchLinks}
        withContacts={tier !== "not_now"}
        busy={env.busy !== undefined}
        onChange={setLinks}
      />
    </div>
  );
}

/** The tiers a new entry with these links can go to: not full, and not Inte nu with a person. */
function openTiers(board: PrioritiesBoard, links: readonly DraftLink[]) {
  return TIERS.filter((tier) => !isFull(board, tier) && tierTakes(tier, links));
}

/**
 * "Ny prioritering": the add flow a record elsewhere opened, over the tiers. The record is the first link (and a
 * lifted Task's title the text); the owner picks the tier among those with room, Viktigast first, and adds. When no
 * tier can take it the block says so. × closes it without a write.
 */
export function NewEntry({
  prefill,
  board,
  env,
  problem,
  onDone,
  onClose,
}: {
  prefill: PriorityPrefill;
  board: PrioritiesBoard;
  env: FormEnv;
  /** The line for a write of this block that did not land. */
  problem?: string;
  onDone: (title: string, tier: PriorityTier) => void;
  onClose: () => void;
}) {
  const { t } = env;
  const headingId = useId();
  const [first] = useState<DraftLink[]>(() => [{ ...prefill.link }]);
  const [links, setLinks] = useState(first);
  const tiers = openTiers(board, links);
  const [chosen, setChosen] = useState<PriorityTier | undefined>(tiers[0]);
  const tier = chosen && tiers.includes(chosen) ? chosen : tiers[0];
  return (
    <section className="prio-new" aria-labelledby={headingId}>
      <div className="prio-new__head">
        <h3 className="prio-tier__head" id={headingId}>
          {t.newEntry}
        </h3>
        <button
          type="button"
          className="sk-iconbtn prio-new__close"
          aria-label={t.close}
          disabled={env.busy !== undefined}
          onClick={onClose}
        >
          <CloseIcon />
        </button>
      </div>
      {tier ? (
        <>
          {tiers.length > 1 ? (
            <Segmented<PriorityTier>
              label={t.newEntryTier}
              options={tiers.map((value) => ({
                value,
                label: t.tiers[value],
              }))}
              value={tier}
              disabled={env.busy !== undefined}
              onChange={setChosen}
            />
          ) : null}
          <AddComposer
            tier={tier}
            env={env}
            at="new"
            initialTitle={prefill.title}
            initialLinks={first}
            onAdded={(title) => onDone(title, tier)}
            onLinks={setLinks}
            closeElsewhere
            onClose={onClose}
          />
          {problem ? (
            <p className="prio-tier__error" role="alert">
              {problem}
            </p>
          ) : null}
        </>
      ) : (
        <p className="prio-tier__hint">{t.newEntryNoRoom}</p>
      )}
    </section>
  );
}

/**
 * Editing an entry in its place: the title (one line, 80 characters), the optional "Vad det betyder" (280) and the
 * links, then Spara and Avbryt. Enter in the title saves, Escape cancels. Spara waits for something to change and sends
 * the reword and the relink in one call (a new title makes the kept links assumptions again, the server's rule).
 */
export function EntryEditor({
  entry,
  tier,
  env,
  onCancel,
  onSaved,
}: {
  entry: PriorityEntry;
  tier: PriorityTier;
  env: FormEnv;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const { t } = env;
  const id = useId();
  const busy = env.busy === entry.id;
  const field = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(entry.title);
  const [note, setNote] = useState(entry.note ?? "");
  const [links, setLinks] = useState<DraftLink[]>(() =>
    linksOf(entry).map(draftOf),
  );
  const changes = [
    rewordChange(entry, title, note),
    relinkChange(entry, links),
  ].filter((change) => change !== undefined);
  // An emptied title is refused by the server: nothing is saved until it has words again.
  const ready = changes.length > 0 && cleanTitle(title) !== "";
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const save = () => {
    if (!ready || busy) return;
    void env.send(changes, entry.id).then((done) => {
      if (done) onSaved();
    });
  };
  const escape = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
  };
  return (
    <div className="prio-edit">
      <label className="start-visually-hidden" htmlFor={`${id}-title`}>
        {t.titleField}
      </label>
      <input
        id={`${id}-title`}
        ref={field}
        type="text"
        className="prio-input"
        value={title}
        maxLength={TITLE_MAX}
        enterKeyHint="done"
        onChange={(event) => setTitle(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            save();
          } else escape(event);
        }}
      />
      <label className="prio-edit__label" htmlFor={`${id}-note`}>
        {t.noteField}
      </label>
      <textarea
        id={`${id}-note`}
        className="prio-input prio-input--note"
        rows={2}
        maxLength={NOTE_MAX}
        value={note}
        placeholder={t.noteHint}
        onChange={(event) => setNote(event.currentTarget.value)}
        onKeyDown={escape}
      />
      <LinkLine
        links={links}
        t={t}
        search={env.searchLinks}
        withContacts={tier !== "not_now"}
        busy={busy}
        onChange={setLinks}
      />
      <div className="prio-edit__actions">
        <button
          type="button"
          className="sk-btn sk-btn--secondary sk-btn--compact"
          disabled={busy || !ready}
          onClick={save}
        >
          {busy ? t.saving : t.save}
        </button>
        <button
          type="button"
          className="sk-btn sk-btn--quiet sk-btn--compact"
          disabled={busy}
          onClick={onCancel}
        >
          {t.cancel}
        </button>
      </div>
    </div>
  );
}
