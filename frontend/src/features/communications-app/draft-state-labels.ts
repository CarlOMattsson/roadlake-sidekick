import type { DeliveryMode, DraftState } from "./transport";

/** A draft left at the service is named with the service (`draftedShort`, `draftedState`), so it has no fixed word. */
type NamedState = Exclude<DraftState, "provider_draft">;
type StateWords = {
  /** In the list's row, after other facts. */
  short: Record<NamedState, string>;
  /** In full, on the draft. */
  full: Record<NamedState, string>;
};

const sendEn: StateWords = {
  short: {
    editing: "draft",
    ready_for_review: "draft to review",
    approved: "approved for sending",
    delivery_pending: "being sent",
    sent: "reply reported sent",
    failed: "not sent",
    delivery_unknown: "check if sent",
    cancelled: "draft discarded",
  },
  full: {
    editing: "Being written",
    ready_for_review: "To review",
    approved: "Approved for sending · Not sent yet",
    delivery_pending: "Being sent",
    sent: "Sent",
    failed: "Not sent",
    delivery_unknown: "Unclear if it was sent",
    cancelled: "Discarded",
  },
};

/** The words for where a draft stands, by what its approval allows: a sending, or a draft saved at the service. */
export const draftWordsEn = {
  byMode: {
    send: sendEn,
    provider_draft: {
      short: {
        ...sendEn.short,
        approved: "approved as a draft",
        delivery_pending: "being saved as a draft",
        delivery_unknown: "check if the draft was saved",
      },
      full: {
        ...sendEn.full,
        approved: "Approved as a draft · Not saved yet",
        delivery_pending: "Being saved as a draft",
        failed: "Not saved as a draft",
        delivery_unknown: "Unclear if the draft was saved",
      },
    },
  } satisfies Record<DeliveryMode, StateWords>,
  draftedShort: (service: string) => `draft in ${service}, not sent`,
  draftedState: (service: string) => `Saved as a draft in ${service}, not sent`,
  /** When it was saved, after `draftedState`. */
  draftedAt: (when: string) => `saved ${when}`,
  discardedState: "The draft was thrown away, not sent",
};

const sendSv: StateWords = {
  short: {
    editing: "utkast",
    ready_for_review: "utkast att granska",
    approved: "godkänt att skicka",
    delivery_pending: "skickas",
    sent: "svar rapporterat skickat",
    failed: "inte skickat",
    delivery_unknown: "kolla om skickat",
    cancelled: "utkast kastat",
  },
  full: {
    editing: "Skrivs",
    ready_for_review: "Att granska",
    approved: "Godkänt att skicka · Inte skickat än",
    delivery_pending: "Skickas",
    sent: "Skickat",
    failed: "Inte skickat",
    delivery_unknown: "Oklart om det skickades",
    cancelled: "Kastat",
  },
};

export const draftWordsSv: typeof draftWordsEn = {
  byMode: {
    send: sendSv,
    provider_draft: {
      short: {
        ...sendSv.short,
        approved: "godkänt som utkast",
        delivery_pending: "läggs som utkast",
        delivery_unknown: "kolla om utkastet sparades",
      },
      full: {
        ...sendSv.full,
        approved: "Godkänt som utkast · Inte sparat än",
        delivery_pending: "Läggs som utkast",
        failed: "Inte sparat som utkast",
        delivery_unknown: "Oklart om utkastet sparades",
      },
    },
  },
  draftedShort: (service) => `utkast i ${service}, inte skickat`,
  draftedState: (service) => `Ligger som utkast i ${service}, inte skickat`,
  draftedAt: (when) => `sparat ${when}`,
  discardedState: "Utkastet kastades, inte skickat",
};
