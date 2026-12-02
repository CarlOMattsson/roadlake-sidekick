/**
 * The links of an entry while the owner adds or edits it (issue #62, the owner's addition: up to three): one chip per
 * link with × to leave it out, and "+ Koppla" while there is room, which opens the search sheet. Nothing is sent from
 * here; the add or the save sends the links with the rest. A link the owner picks is stored as confirmed.
 */
import { useEffect, useRef, useState } from "react";

import { CloseIcon, PlusIcon } from "../../mcp-apps/ui/icons";
import { SearchSheet, useSheetSearch } from "../../mcp-apps/ui/search-sheet";
import type { PrioritiesLabels } from "./labels";
import type { LinkHit, LinkSearch } from "./link-search";
import { LINKS_MAX, sameLink, type DraftLink } from "./model";

/** The search tool takes at most 100 characters. */
const SEARCH_MAX_LENGTH = 100;

/** How a link is said: "Projekt: Uppsatsen", or the kind alone when the read gave no name. */
export function linkName(link: DraftLink, t: PrioritiesLabels): string {
  const kind = t.linkKinds[link.kind];
  return link.label ? t.linkNamed(kind, link.label) : kind;
}

export function LinkLine({
  links,
  t,
  search,
  withContacts,
  busy,
  onChange,
}: {
  links: readonly DraftLink[];
  t: PrioritiesLabels;
  /** Absent where the host has no search: the chips can still be removed, nothing can be added. */
  search?: LinkSearch;
  /** False under Inte nu: the sheet finds no people and says why. */
  withContacts: boolean;
  busy: boolean;
  onChange: (links: DraftLink[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const room = links.length < LINKS_MAX;
  const closeSheet = () => {
    setOpen(false);
    requestAnimationFrame(() => addButton.current?.focus());
  };
  if (links.length === 0 && !search) return null;
  return (
    <>
      <div className="prio-linkline" role="group" aria-label={t.links}>
        {links.length > 0 ? (
          <ul className="prio-chips">
            {links.map((link) => {
              const name = linkName(link, t);
              const assumed = link.status === "unverified";
              return (
                <li
                  key={`${link.kind}:${link.id}`}
                  className="prio-chip"
                  data-assumed={assumed ? "true" : undefined}
                >
                  <span className="prio-chip__text">
                    <span className="prio-chip__kind">
                      {t.linkKinds[link.kind]}
                    </span>
                    {link.label ? ` ${link.label}` : null}
                    {assumed ? (
                      <span className="start-visually-hidden">{`, ${t.assumption}`}</span>
                    ) : null}
                  </span>
                  <button
                    type="button"
                    className="sk-iconbtn prio-chip__remove"
                    aria-label={t.unlink(name)}
                    disabled={busy}
                    onClick={() =>
                      onChange(links.filter((other) => !sameLink(other, link)))
                    }
                  >
                    <CloseIcon />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
        {search && room ? (
          <button
            ref={addButton}
            type="button"
            className="sk-btn sk-btn--quiet sk-btn--compact prio-linkline__add"
            aria-expanded={open}
            disabled={busy}
            onClick={() => setOpen(!open)}
          >
            <PlusIcon />
            {t.link}
          </button>
        ) : null}
        {search && !room ? (
          <span className="prio-linkline__full">{t.linksFull}</span>
        ) : null}
      </div>
      {open && search && room ? (
        <LinkSheet
          t={t}
          search={search}
          withContacts={withContacts}
          linked={links}
          onPick={(hit) => {
            onChange([
              ...links,
              { kind: hit.kind, id: hit.recordId, label: hit.title },
            ]);
            closeSheet();
          }}
          onClose={closeSheet}
        />
      ) : null}
    </>
  );
}

/**
 * "Koppla till": the family's search sheet over one field that finds Areas, Projects, Processes, Contacts and Tasks at
 * once, each hit with its kind under its name. Under Inte nu people are not searched, and the sheet says so before any
 * search, so the server's refusal (`contact_not_in_not_now`) is never the first the owner hears of it. A record that is
 * linked already says so, and a tap on it only closes the sheet.
 */
function LinkSheet({
  t,
  search,
  withContacts,
  linked,
  onPick,
  onClose,
}: {
  t: PrioritiesLabels;
  search: LinkSearch;
  withContacts: boolean;
  linked: readonly DraftLink[];
  onPick: (hit: LinkHit) => void;
  onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const state = useSheetSearch<LinkHit>((query) =>
    search(query, { withContacts }),
  );
  useEffect(() => {
    input.current?.focus();
  }, []);
  return (
    <SearchSheet<LinkHit>
      title={t.linkSheet}
      words={{
        close: t.close,
        placeholder: withContacts ? t.linkSearch : t.linkSearchNoContact,
        hint: t.linkSearchHint,
        loading: t.linkSearching,
        noMatches: t.linkNoMatches,
        more: t.linkSearching,
      }}
      locale={t.dateLocale}
      search={state}
      busy={false}
      maxLength={SEARCH_MAX_LENGTH}
      inputRef={input}
      onClose={onClose}
      before={
        withContacts ? undefined : (
          <p className="prio-sheet__note">{t.noContactHere}</p>
        )
      }
      renderHit={(hit) => {
        const current = linked.some(
          (link) => link.kind === hit.kind && link.id === hit.recordId,
        );
        return (
          <button
            type="button"
            className="sk-search-sheet__row prio-sheet__row"
            aria-current={current || undefined}
            onClick={() => (current ? onClose() : onPick(hit))}
          >
            <span className="sk-search-sheet__name">
              {hit.title}
              <span className="sk-search-sheet__meta">
                {current
                  ? `${t.linkKinds[hit.kind]} · ${t.linkCurrent}`
                  : t.linkKinds[hit.kind]}
              </span>
            </span>
          </button>
        );
      }}
    />
  );
}
