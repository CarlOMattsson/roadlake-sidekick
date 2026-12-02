import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { CloseIcon, MoreIcon, PlusIcon } from "../../mcp-apps/ui/icons";
import { onEscapeKey } from "../../mcp-apps/ui/key-scope";
import { Menu, MenuItem, useMenuPopover } from "../../mcp-apps/ui/menu";
import type { PrioritiesLabels } from "./labels";
import type { LinkSearch } from "./link-search";
import {
  entriesOf,
  hasDetail,
  interpretationOf,
  isFull,
  linksOf,
  otherTiers,
  tierTakes,
  type PrioritiesBoard,
  type PriorityChange,
  type PriorityEntry,
  type PriorityTier,
} from "./model";
import type { BoardProblem } from "./use-board";
import { EntryDetail, detailChip } from "./entry-detail";
import { AddComposer, EntryEditor, type FormEnv } from "./entry-forms";

/** What a tier needs of the card: the board, the writes and where the owner is editing. */
export type TierEnv = {
  board: PrioritiesBoard;
  t: PrioritiesLabels;
  /** Absent where the host has no set_priorities: the tier is read only. */
  send?: (
    changes: PriorityChange[],
    at: string,
    tier?: PriorityTier,
  ) => Promise<boolean>;
  busy?: string;
  problem?: BoardProblem;
  /** Finds records to link while adding or editing; absent where the host has no search. */
  searchLinks?: LinkSearch;
  /** "Ny prioritering" is open over the tiers: they draw no add row of their own, so one field is open at a time. */
  addingElsewhere?: boolean;
  /** The full view: notes under the titles and the full tier's sentence. The inline card keeps one line per entry. */
  roomy: boolean;
  /** The one field open on the card: an add field (`add:<tier>`) or an entry being edited (its id). */
  editing?: string;
  onEditing: (key: string | undefined) => void;
  onRemove: (entry: PriorityEntry, tier: PriorityTier) => void;
  onMoved: (
    entry: PriorityEntry,
    tier: PriorityTier,
    position?: number,
  ) => void;
  /** Says a change politely that moves nothing on screen (a link confirmed or removed). */
  onAnnounce: (text: string) => void;
};

/**
 * One tier of the board: its heading ("Viktigast", with "3 av 3" when it is full), its entries numbered 1–3 in order,
 * and "+ Lägg till" while there is room. A full tier says why there is no add row: in the inline card by the count at
 * the heading (nine entries must fit one phone screen), in the full view also with the sentence. A failed write that
 * started in this tier stands under it as one line with its retry.
 */
export function TierSection({
  tier,
  env,
}: {
  tier: PriorityTier;
  env: TierEnv;
}) {
  const { board, t } = env;
  const headingId = useId();
  const entries = entriesOf(board, tier);
  const full = isFull(board, tier);
  const addKey = `add:${tier}`;
  const adding = env.editing === addKey;
  const addButton = useRef<HTMLButtonElement>(null);
  const tierName = t.tiers[tier];
  const problem = env.problem;
  const problemHere =
    problem &&
    problem.kind !== "conflict" &&
    (problem.at === addKey ||
      entries.some((entry) => entry.id === problem.at) ||
      (problem.kind === "full" && problem.tier === tier));

  const { onEditing } = env;
  // A tier that filled while its add field was open closes the field.
  useEffect(() => {
    if (adding && full) onEditing(undefined);
  }, [adding, full, onEditing]);

  return (
    <section className="prio-tier" aria-labelledby={headingId}>
      <h3 className="prio-tier__head" id={headingId}>
        {tierName}
        {full ? (
          <span className="prio-tier__count">
            {" "}
            <span aria-hidden="true">{t.full}</span>
            <span className="start-visually-hidden">{t.fullHint}</span>
          </span>
        ) : null}
      </h3>
      <ol className="prio-list" aria-labelledby={headingId}>
        {entries.map((entry, index) => (
          <EntryRow
            key={entry.id}
            entry={entry}
            tier={tier}
            position={index + 1}
            count={entries.length}
            env={env}
          />
        ))}
        {!full && env.send && !env.addingElsewhere ? (
          <li className="prio-row prio-row--add">
            {adding ? (
              <AddComposer
                tier={tier}
                env={formEnv(env)}
                at={addKey}
                onClose={() => {
                  env.onEditing(undefined);
                  requestAnimationFrame(() => addButton.current?.focus());
                }}
              />
            ) : (
              <button
                ref={addButton}
                type="button"
                className="sk-action-row prio-add"
                aria-label={t.addTo(tierName)}
                disabled={env.busy !== undefined}
                onClick={() => env.onEditing(addKey)}
              >
                <PlusIcon />
                {t.add}
              </button>
            )}
          </li>
        ) : null}
      </ol>
      {full && env.roomy && env.send ? (
        <p className="prio-tier__hint" aria-hidden="true">
          {t.fullHint}
        </p>
      ) : null}
      {problemHere && problem ? (
        <p className="prio-tier__error" role="alert">
          {problemText(problem, tierName, t)}{" "}
          {problem.kind === "failed" ? (
            <button
              type="button"
              className="sk-error-retry sk-error-retry--text"
              onClick={problem.retry}
            >
              {t.retry}
            </button>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}

/** The forms' part of a tier's env; the forms are drawn only where the card can write. */
function formEnv(env: TierEnv): FormEnv {
  return {
    t: env.t,
    send: env.send ?? (() => Promise.resolve(false)),
    busy: env.busy,
    searchLinks: env.searchLinks,
  };
}

/** The line for a write that did not land: under its tier, or under the new entry. */
export function problemText(
  problem: BoardProblem,
  tierName: string,
  t: PrioritiesLabels,
): string {
  if (problem.kind === "full") return t.fullRefused(tierName);
  if (problem.kind === "refused")
    return problem.reason === "contact_not_in_not_now"
      ? t.contactNotInNotNow
      : t.linkNotFound;
  return t.writeFailed;
}

/**
 * One entry: its place (1–3, drawn, and said by the list), the title on one line (the note under it in the full view),
 * a chip that opens what it is read as (inline), and ⋯ with Ändra, Flytta upp/ned, Flytta till the other tiers and Ta bort. A tap on the title
 * edits it in place; Alt+↑/↓ on the title moves it a place. No drag gestures (design §6.1).
 */
function EntryRow({
  entry,
  tier,
  position,
  count,
  env,
}: {
  entry: PriorityEntry;
  tier: PriorityTier;
  position: number;
  count: number;
  env: TierEnv;
}) {
  const { t, board } = env;
  const [menuOpen, setMenuOpen] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  const titleButton = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const popover = useMenuPopover();
  const editing = env.editing === entry.id;
  const held = env.busy === entry.id;
  const locked = env.busy !== undefined;
  const send = env.send;
  const detailId = useId();
  const [detailOpen, setDetailOpen] = useState(false);
  const interpretation = interpretationOf(entry);
  // The full view shows what the entry is read as under it; inline it waits behind the row's chip.
  const detailShown = hasDetail(entry) && (env.roomy || detailOpen);
  const chip = env.roomy ? undefined : detailChip(entry, t);

  const reorder = (to: number) => {
    if (!send || to < 1 || to > count || locked) return;
    void send([{ op: "reorder", id: entry.id, position: to }], entry.id).then(
      (done) => {
        if (done) env.onMoved(entry, tier, to);
      },
    );
  };
  const move = (to: PriorityTier) => {
    if (!send || locked) return;
    void send([{ op: "move", id: entry.id, tier: to }], entry.id, to).then(
      (done) => {
        if (done) env.onMoved(entry, to);
      },
    );
  };
  const closeMenu = () => setMenuOpen(false);

  if (editing && send)
    return (
      <li className="prio-row prio-row--edit" data-entry-id={entry.id}>
        <EntryEditor
          entry={entry}
          tier={tier}
          env={formEnv(env)}
          onCancel={() => {
            env.onEditing(undefined);
            requestAnimationFrame(() => titleButton.current?.focus());
          }}
          onSaved={() => env.onEditing(undefined)}
        />
      </li>
    );

  const titleKeys = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!event.altKey) return;
    if (event.key === "ArrowUp") {
      event.preventDefault();
      reorder(position - 1);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      reorder(position + 1);
    }
  };

  const text = (
    <span className="prio-row__text">
      <span className="prio-row__title">{entry.title}</span>
      {env.roomy && entry.note ? (
        <span className="prio-row__note">{entry.note}</span>
      ) : null}
      {env.roomy && interpretation ? (
        <span className="prio-row__reading">{interpretation}</span>
      ) : null}
    </span>
  );

  return (
    <li
      className="prio-row"
      data-entry-id={entry.id}
      aria-busy={held || undefined}
    >
      <span className="prio-row__num" aria-hidden="true">
        {position}
      </span>
      {send ? (
        <button
          ref={titleButton}
          type="button"
          className="prio-row__body"
          aria-label={t.editEntry(entry.title)}
          disabled={locked}
          onClick={() => env.onEditing(entry.id)}
          onKeyDown={titleKeys}
        >
          {text}
        </button>
      ) : (
        <span className="prio-row__body">{text}</span>
      )}
      {chip ? (
        <button
          type="button"
          className="prio-row__chip"
          data-assumed={chip.assumed ? "true" : undefined}
          aria-label={`${t.showDetail(entry.title)}: ${chip.text}`}
          aria-expanded={detailOpen}
          aria-controls={detailId}
          onClick={() => setDetailOpen(!detailOpen)}
        >
          {chip.text}
        </button>
      ) : null}
      {send ? (
        <button
          ref={moreButton}
          type="button"
          className="sk-iconbtn sk-iconbtn--row prio-row__more"
          aria-label={t.rowMenu(entry.title)}
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? menuId : undefined}
          disabled={locked}
          onClick={() => setMenuOpen(!menuOpen)}
          onKeyDown={(event) => {
            if (menuOpen) onEscapeKey(event, closeMenu);
          }}
        >
          <MoreIcon />
        </button>
      ) : null}
      {menuOpen && send ? (
        <Menu
          id={menuId}
          anchor={moreButton}
          label={t.rowMenu(entry.title)}
          panelClassName="sk-menu-panel prio-menu"
          onClose={closeMenu}
        >
          {!popover ? (
            <div className="prio-menu__head">
              <p className="prio-menu__name">{entry.title}</p>
              <button
                type="button"
                className="sk-iconbtn"
                aria-label={t.closeMenu}
                onClick={() => {
                  moreButton.current?.focus();
                  closeMenu();
                }}
              >
                <CloseIcon />
              </button>
            </div>
          ) : null}
          <MenuItem
            label={t.edit}
            onChoose={() => {
              closeMenu();
              env.onEditing(entry.id);
            }}
          />
          {position > 1 ? (
            <MenuItem
              label={t.moveUp}
              onChoose={() => {
                closeMenu();
                reorder(position - 1);
              }}
            />
          ) : null}
          {position < count ? (
            <MenuItem
              label={t.moveDown}
              onChoose={() => {
                closeMenu();
                reorder(position + 1);
              }}
            />
          ) : null}
          {otherTiers(tier).map((other) => {
            // Inte nu takes no person: the move is held back here, before the server would refuse it.
            const barred = isFull(board, other)
              ? t.full
              : tierTakes(other, linksOf(entry))
                ? undefined
                : t.hasContact;
            return (
              <MenuItem
                key={other}
                label={t.moveTo(t.tiers[other])}
                disabled={barred !== undefined}
                meta={barred}
                onChoose={() => {
                  closeMenu();
                  move(other);
                }}
              />
            );
          })}
          <MenuItem
            danger
            label={t.remove}
            onChoose={() => {
              closeMenu();
              env.onRemove(entry, tier);
            }}
          />
        </Menu>
      ) : null}
      {detailShown ? (
        <EntryDetail
          id={detailId}
          entry={entry}
          env={env}
          interpretation={env.roomy ? undefined : interpretation}
        />
      ) : null}
    </li>
  );
}
