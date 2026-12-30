/** Who a reply goes to and its subject, as fields. */
export type HeadFields = { to: string; subject: string };

/** How a write of the head went; "stale": the draft had moved on, and is being read again. */
export type HeadOutcome = "saved" | "stale" | "failed";

export type HeldForm = HeadFields & {
  /** The draft it was written for. */
  id: string;
  /** The recipients and subject the owner started from, as they last saw them. */
  base: HeadFields;
  outcome?: HeadOutcome;
};

/**
 * The forms being written, by matter, for as long as the app runs. A view comes and goes (the matter over its draft, a
 * turned phone, another matter, another room); what the owner has written and not saved stays until they save it, cancel
 * it or put it aside. It is the owner's text about other people: never stored, and forgotten when the pairing ends.
 */
const forms = new Map<string, HeldForm>();
const listeners = new Set<() => void>();

const tell = () => {
  for (const listener of [...listeners]) listener();
};

export const heldForm = (itemId: string | undefined) =>
  itemId === undefined ? undefined : forms.get(itemId);

export function holdForm(itemId: string, form: HeldForm | undefined) {
  if (forms.get(itemId) === form) return;
  if (form) forms.set(itemId, form);
  else forms.delete(itemId);
  tell();
}

export function subscribeForms(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function forgetHeadForms() {
  forms.clear();
  tell();
}
