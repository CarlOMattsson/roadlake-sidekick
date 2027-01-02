import { useEffect, useSyncExternalStore } from "react";

import { heldByMatter, subscribeHeld } from "./held";
import { isLocked, type ServerDraft } from "./server-draft";
import type { DraftHead } from "./transport";

/** Who a reply goes to and its subject, as fields. */
export type HeadFields = { to: string; subject: string };

/** How a write of the head went; "stale": the draft had moved on, and is being read again. */
export type HeadOutcome = "saved" | "stale" | "failed";

type HeldForm = HeadFields & {
  /** The draft it was written for. */
  id: string;
  /** The recipients and subject the owner started from, as they last saw them. */
  base: HeadFields;
  outcome?: HeadOutcome;
};

/** The forms being written (held.ts). */
export const headForms = heldByMatter<HeldForm>();

/** The recipients in the field: one per line. A comma or semicolon parts them only after an address, so a name may hold one. */
export function recipientsIn(text: string): string[] {
  return text
    .split(/\n|(?<=@[^\s,;"<>]+>?)\s*[,;]/)
    .map((one) => one.trim())
    .filter(Boolean);
}

export type HeadForm = HeadFields & {
  /** Someone else changed who the reply goes to, or its subject, while the owner did: one of the two is chosen. */
  conflict: boolean;
  outcome?: HeadOutcome;
  type: (change: Partial<HeadFields>) => void;
  save: () => void;
  close: () => void;
};

export type HeadEditing = {
  /** The form while it is open; what is written in it is `dirty` until it has been saved. */
  form: HeadForm | null;
  dirty: boolean;
  /** What was written for a draft it can no longer be saved in: another took its place, or it is closed to changes. */
  lost: (HeadFields & { dismiss: () => void }) | null;
  open: () => void;
};

const headOf = (draft: ServerDraft): HeadFields => ({
  to: draft.recipients.join("\n"),
  subject: draft.subject ?? "",
});

const same = (a: HeadFields, b: HeadFields) =>
  a.subject.trim() === b.subject.trim() &&
  JSON.stringify(recipientsIn(a.to)) === JSON.stringify(recipientsIn(b.to));

const unsaved = (form: HeldForm | undefined): form is HeldForm =>
  form !== undefined && form.outcome !== "saved" && !same(form, form.base);

/** Whether the draft can take what the form holds: the one it was written for, sent by a service, and open to changes. */
const takes = (
  draft: ServerDraft | null,
  form: HeldForm,
): draft is ServerDraft =>
  draft?.id === form.id && draft.provider !== null && !isLocked(draft.state);

/** Whether a change of who the reply goes to waits to be saved: the draft is not ready for review, nor approved, until then. */
export function headHolds(
  itemId: string | undefined,
  draft: ServerDraft | null,
): boolean {
  const form = headForms.get(itemId);
  return unsaved(form) && takes(draft, form);
}

/** The form as the draft now stands: closed by its own save once that is read back, and following a head nobody here changed. */
function against(
  form: HeldForm | undefined,
  draft: ServerDraft | null,
  stale: boolean,
): HeldForm | undefined {
  if (!form) return undefined;
  if (!takes(draft, form)) return unsaved(form) ? form : undefined;
  if (form.outcome === "saved") return stale ? form : undefined;
  const now = headOf(draft);
  if (same(now, form.base) || (unsaved(form) && !same(form, now))) return form;
  return { id: form.id, ...now, base: now };
}

/** Whether the service the reply goes through has a subject to it. */
export function hasSubject({ provider }: ServerDraft): boolean {
  return provider === "gmail" || provider === "outlook";
}

/**
 * The form for who a matter's reply goes to and its subject. It rests on the head the owner saw: another version of the
 * draft with the same head changes nothing here, one with another head is taken when nothing has been written, and is a
 * conflict otherwise. `draft` is undefined until the matter has been read, and nothing is concluded from that.
 */
export function useHeadForm(
  itemId: string | undefined,
  draft: ServerDraft | null | undefined,
  stale: boolean,
  onSave: (head: DraftHead) => Promise<HeadOutcome>,
): HeadEditing {
  const held = useSyncExternalStore(subscribeHeld, () => headForms.get(itemId));
  const form = draft === undefined ? held : against(held, draft, stale);
  useEffect(() => {
    if (itemId !== undefined && form !== held) headForms.set(itemId, form);
  }, [itemId, form, held]);

  const none = { form: null, dirty: false, lost: null, open: () => undefined };
  if (itemId === undefined || draft === undefined) return none;
  const close = () => headForms.set(itemId, undefined);
  if (form && !takes(draft, form))
    return {
      ...none,
      lost: { to: form.to, subject: form.subject, dismiss: close },
      // What was written comes along to the draft that took the place: seen in the fields, and not saved by itself.
      open: () =>
        draft &&
        headForms.set(itemId, {
          ...started(draft),
          to: form.to,
          subject: form.subject,
        }),
    };
  if (!draft) return none;
  const now = headOf(draft);
  const open = () => headForms.set(itemId, started(draft));
  if (!form) return { ...none, open };
  const dirty = unsaved(form);
  return {
    dirty,
    lost: null,
    open,
    form: {
      to: form.to,
      subject: form.subject,
      conflict: dirty && !same(now, form.base),
      outcome: form.outcome,
      type: (change) =>
        headForms.set(itemId, { ...form, ...change, outcome: undefined }),
      save: () => {
        // What stands on screen now is what the owner saw when they chose.
        headForms.set(itemId, { ...form, base: now, outcome: undefined });
        void onSave({
          recipients: recipientsIn(form.to),
          ...(hasSubject(draft) ? { subject: form.subject.trim() } : {}),
        }).then((outcome) => {
          const latest = headForms.get(itemId);
          if (latest?.id === form.id)
            headForms.set(itemId, { ...latest, outcome });
        });
      },
      close,
    },
  };
}

function started(draft: ServerDraft): HeldForm {
  const now = headOf(draft);
  return { id: draft.id, ...now, base: now };
}
