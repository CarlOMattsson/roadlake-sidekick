import { type ReactNode, type RefObject } from "react";
import { contactMeta } from "../contacts/contacts-sections";
import { initialsOf } from "../../mcp-apps/ui/initials";
import {
  SearchSheet,
  useSheetSearch,
  type SheetSearch,
} from "../../mcp-apps/ui/search-sheet";
import type { WorkLabels } from "../shared/labels";
import {
  isForbidden,
  type WorkContactSummary,
  type WorkTransport,
} from "../transport/transport";

/**
 * The search over the owner's Contacts that the link sheet and the waiting-on picker share: the shared sheet search
 * (debounce, newest answer wins, "Show more") over `list_contacts`.
 */
export function useContactSearch(transport: WorkTransport) {
  return useSheetSearch<WorkContactSummary>(
    (q, cursor) =>
      cursor === undefined
        ? transport.searchContacts(q)
        : transport.searchContacts(q, cursor),
    { isForbidden },
  );
}

/** The state of a Contact search, as `useContactSearch` returns it. */
export type ContactSearch = SheetSearch<WorkContactSummary>;

/**
 * One hit of the search: a button that picks the Contact (the 32 avatar and the name). With `note` the Contact is shown, not
 * offered: a row with the note under the name.
 */
export function ContactHit({
  contact,
  note,
  disabled,
  busy,
  onPick,
}: {
  contact: WorkContactSummary;
  note?: string;
  disabled: boolean;
  busy: boolean;
  onPick: () => void;
}) {
  const avatar = (
    <span className="work-link-avatar" aria-hidden="true">
      {initialsOf(contact.display_name)}
    </span>
  );
  const profile = contactMeta(contact);
  const name = (
    <span className="sk-search-sheet__name">
      {contact.display_name}
      {profile && <span className="sk-search-sheet__meta">{profile}</span>}
      {note !== undefined && (
        <span className="sk-search-sheet__meta">{note}</span>
      )}
    </span>
  );
  if (note !== undefined)
    return (
      <div className="sk-search-sheet__row">
        {avatar}
        {name}
      </div>
    );
  return (
    <button
      type="button"
      className="sk-search-sheet__row"
      disabled={disabled}
      aria-busy={busy || undefined}
      onClick={onPick}
    >
      {avatar}
      {name}
    </button>
  );
}

/**
 * The sheet over the owner's Contacts, on the shared search sheet (see search-sheet.css): the title, the hits and the
 * search field at the sheet's foot. What a hit does is the caller's (`renderHit`); `empty` is what follows "no contact
 * matches" (a create row), and `footer` is the failure line of the caller's own write. Esc and × call `onClose`.
 */
export function ContactSearchSheet({
  title,
  labels: t,
  search,
  busy,
  inputRef,
  onClose,
  renderHit,
  empty,
  footer,
}: {
  title: string;
  labels: WorkLabels;
  search: ContactSearch;
  /** The caller's write is running: the close button is off. */
  busy: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  onClose: () => void;
  renderHit: (contact: WorkContactSummary) => ReactNode;
  empty?: (query: string) => ReactNode;
  footer?: ReactNode;
}) {
  return (
    <SearchSheet
      title={title}
      words={{
        close: t.closeContactSearch,
        placeholder: t.contactSearchPlaceholder,
        hint: t.contactSearchHint,
        loading: t.loading,
        forbidden: t.contactsForbidden,
        noMatches: t.noContactMatches,
        more: t.more,
      }}
      locale={t.dateLocale}
      search={search}
      busy={busy}
      inputRef={inputRef}
      onClose={onClose}
      renderHit={renderHit}
      empty={empty}
      footer={footer}
    />
  );
}
