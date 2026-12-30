import type { ServerDraft } from "@/features/communications-app/server-draft";
import type {
  Delivery,
  Draft,
  DraftSummary,
  ReplyTarget,
} from "@/features/communications-app/transport";

// Synthetic drafts for the Communications tests: fixed ids and made-up names, no personal data.

export const DRAFT_ID = "019f1000-0000-7000-8000-00000000d001";

/** What a draft carries before anyone names a service: the phase 1 shape. */
export const NO_DESTINATION = {
  provider: null,
  account: null,
  recipients: [],
  subject: null,
  replyTarget: null,
  files: [],
  mode: "send",
  needsUpdate: false,
  deliveries: [],
  approvalEndsAt: null,
  withdrawn: null,
  lapsedAt: null,
  erased: false,
} satisfies Partial<ServerDraft>;

/** The same as the fields a read carries beside the summary. */
export const NO_DETAILS = {
  recipients: [],
  approval_withdrawn_recipients: null,
  subject: null,
  reply_target: null,
  body_erased_at: null,
  deliveries: [],
  attachments: [],
  approval_withdrawn_attachments: null,
  approval_requires: null,
} satisfies Partial<Draft>;

/** The message a reply answers; the server says it is the one the matter points to. */
export const TARGET: ReplyTarget = {
  provider: "google_gmail",
  kind: "mail",
  account_ref: "privat",
  external_id: "thread-17",
  instance_ref: null,
  url: "https://mail.google.com/mail/u/0/#inbox/thread-17",
  is_matter_thread: true,
};

export function delivery(overrides: Partial<Delivery> = {}): Delivery {
  return {
    id: "019f1000-0000-7000-8000-00000000a001",
    outcome: "pending",
    evidence: null,
    error_code: null,
    started_at: "2026-12-11T09:00:00Z",
    outcome_at: null,
    drafted_at: null,
    message: null,
    ...overrides,
  };
}

/** A draft ready to approve as get_communication_item returns it. */
export function draftRecord(overrides: Partial<Draft> = {}): Draft {
  return {
    id: DRAFT_ID,
    item_id: "019f1000-0000-7000-8000-00000000c001",
    version: 3,
    state: "ready_for_review",
    last_edited_by: "assistant",
    destination: {
      label: "Anna",
      provider: "gmail",
      account_label: "Privat",
      delivery_mode: "send",
    },
    approval_expires_at: null,
    approval_lapsed_at: null,
    approval_withdrawn_at: null,
    approval_withdrawn_fields: [],
    approval_withdrawn_recipients: null,
    evidence: null,
    digest: "a".repeat(64),
    body_length: 60,
    closed_at: null,
    created_at: "2026-12-11T08:00:00Z",
    updated_at: "2026-12-11T08:30:00Z",
    body: "Hej Anna!\n\nTack för offerten. Vi återkommer på torsdag.",
    recipients: ["Anna Andersson <anna@example.org>", "styrelsen@example.org"],
    subject: "Offerten",
    reply_target: TARGET,
    body_erased_at: null,
    deliveries: [],
    attachments: [],
    approval_withdrawn_attachments: null,
    approval_requires: null,
    ...overrides,
  };
}

/** What decide_communication_draft and save_communication_draft answer about a draft: the record without its text. */
export function summaryOf(draft: Draft): DraftSummary {
  const {
    id,
    item_id,
    version,
    state,
    last_edited_by,
    destination,
    approval_expires_at,
    approval_lapsed_at,
    approval_withdrawn_at,
    approval_withdrawn_fields,
    evidence,
    digest,
    body_length,
    closed_at,
    created_at,
    updated_at,
  } = draft;
  return {
    id,
    item_id,
    version,
    state,
    last_edited_by,
    destination,
    approval_expires_at,
    approval_lapsed_at,
    approval_withdrawn_at,
    approval_withdrawn_fields,
    evidence,
    digest,
    body_length,
    closed_at,
    created_at,
    updated_at,
  };
}
