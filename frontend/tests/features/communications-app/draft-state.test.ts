import { describe, expect, it } from "vitest";
import {
  draftNotice,
  draftReducer,
  editorFrom,
  EMPTY_EDITOR,
  noticeParts,
  saveLine,
  type DraftEditor,
} from "@/features/communications-app/draft-state";
import {
  draftForm,
  openDraft,
  withdrawnOf,
  type ServerDraft,
} from "@/features/communications-app/server-draft";
import type {
  Draft,
  DraftSummary,
  DraftText,
} from "@/features/communications-app/transport";
import { recipientChange } from "@/features/communications-app/recipient-change";
import {
  saveWrite,
  shouldAutosave,
} from "@/features/communications-app/draft-save";
import { NO_DESTINATION, NO_DETAILS } from "./draft-fixtures";

// Fixtures: UUID-like ids and fixed ISO times. No personal data.
function uuid(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

const ITEM_ID = uuid(1);
const DRAFT_ID = uuid(101);
const AT = "2026-12-01T10:00:00.000Z";
const LABEL = "Anna, e-mail";
const TEXT = "Thanks, I will reply on Monday.";

/** The server copy the editor starts from: version 1. */
function server(overrides: Partial<ServerDraft> = {}): ServerDraft {
  return {
    id: DRAFT_ID,
    version: 1,
    digest: "digest-1",
    state: "editing",
    lastEditedBy: "assistant",
    updatedAt: AT,
    body: TEXT,
    label: LABEL,
    ...NO_DESTINATION,
    ...overrides,
  };
}

/** A draft summary of DRAFT_ID. The default is version 2, a newer copy than `server()`. */
function summary(overrides: Partial<DraftSummary> = {}): DraftSummary {
  return {
    id: DRAFT_ID,
    item_id: ITEM_ID,
    body_length: 31,
    closed_at: null,
    created_at: AT,
    approval_expires_at: null,
    approval_lapsed_at: null,
    approval_withdrawn_at: null,
    approval_withdrawn_fields: [],
    evidence: null,
    destination: {
      label: LABEL,
      provider: null,
      account_label: null,
      delivery_mode: "send",
    },
    digest: "digest-2",
    last_edited_by: "owner",
    state: "editing",
    updated_at: AT,
    version: 2,
    ...overrides,
  };
}

/** A newer copy of the draft (version 2) with the given text. */
function later(body: string): ServerDraft {
  return server({ version: 2, digest: "digest-2", body });
}

/** A draft as get_communication_item lists it: a summary with its body. */
function draftRecord(
  overrides: Partial<DraftSummary> & { body?: string } = {},
): Draft {
  const { body = "Draft body", ...rest } = overrides;
  return {
    ...summary(rest),
    body,
    ...NO_DETAILS,
  };
}

const clean = (draft: ServerDraft = server()): DraftEditor => editorFrom(draft);

const typed = (state: DraftEditor, body?: string, label?: string) =>
  draftReducer(state, { type: "typed", body, label });

const loaded = (state: DraftEditor, draft: ServerDraft | null) =>
  draftReducer(state, { type: "loaded", draft });

/** A read of a matter with no open draft, whose latest reply was sent. */
const closed = (state: DraftEditor, sent: ServerDraft) =>
  draftReducer(state, { type: "loaded", draft: null, sent });

const seen = (state: DraftEditor, draft: DraftSummary | null) =>
  draftReducer(state, { type: "summary", summary: draft });

const saved = (
  state: DraftEditor,
  draft: DraftSummary,
  sent: DraftText | undefined,
) => draftReducer(state, { type: "saved", summary: draft, sent });

/** Runs an action that carries no payload. */
function step(
  state: DraftEditor,
  type: "saveStarted" | "saveFailed" | "saveStale" | "keepMine" | "takeTheirs",
): DraftEditor {
  return draftReducer(state, { type });
}

/** An editor with the owner's text on a conflict with Claude's newer copy. */
function conflicted(): DraftEditor {
  return loaded(typed(clean(), "My words"), later("Claude's words"));
}

describe("draftReducer: typing", () => {
  it("makes the editor dirty when the owner types, and keeps the server copy", () => {
    const start = clean();
    const next = typed(start, "Changed");
    expect(next.dirty).toBe(true);
    expect(next.body).toBe("Changed");
    expect(next.label).toBe(LABEL);
    expect(next.server).toBe(start.server);
  });

  it("is clean again when typing back to the server text", () => {
    expect(typed(typed(clean(), "Changed"), TEXT).dirty).toBe(false);
  });
});

describe("draftReducer: loaded", () => {
  it("replaces a clean editor's text with the newer server copy", () => {
    const next = loaded(clean(), later("Newer text"));
    expect(next.body).toBe("Newer text");
    expect(next.server?.version).toBe(2);
    expect(next.dirty).toBe(false);
    expect(next.conflict).toBeNull();
  });

  it("keeps a dirty editor's text and reports a conflict when the server text differs", () => {
    const start = typed(clean(), "My words");
    const claudes = later("Claude's words");
    const next = loaded(start, claudes);
    expect(next.conflict).toEqual(claudes);
    expect(next.body).toBe("My words");
    expect(next.label).toBe(LABEL);
    expect(next.dirty).toBe(true);
    expect(next.server).toEqual(start.server);
  });

  it("clears dirty when the owner's text already matches the newer server copy", () => {
    const next = loaded(typed(clean(), "Same words"), later("Same words"));
    expect(next.dirty).toBe(false);
    expect(next.server?.version).toBe(2);
    expect(next.conflict).toBeNull();
  });

  it("only clears stale when a dirty editor already holds the server copy", () => {
    const stale = { ...typed(clean(), "Mine"), stale: true };
    const next = loaded(stale, server());
    expect(next.stale).toBe(false);
    expect(next.conflict).toBeNull();
    expect(next.dirty).toBe(true);
    expect(next.body).toBe("Mine");
  });

  it("keeps the text when the draft was closed while the owner typed", () => {
    const next = loaded(typed(clean(), "Still mine"), null);
    expect(next.server).toBeNull();
    expect(next.body).toBe("Still mine");
    expect(next.dirty).toBe(true);
    expect(next.conflict).toBeNull();
  });

  it("only marks the editor stale while a save is out", () => {
    const saving = step(typed(clean(), "Saving this"), "saveStarted");
    const next = loaded(saving, later("Other"));
    expect(next.stale).toBe(true);
    expect(next.saving).toBe(true);
    expect(next.body).toBe("Saving this");
    expect(next.conflict).toBeNull();
  });
});

describe("draftReducer: the owner's saved text put aside by Claude", () => {
  const TYPED = "Thanks, Tuesday suits me better.";
  const rewritten = later("Thanks, I will reply next week.");
  /** The owner's text, typed and saved by itself. */
  const autosaved = () =>
    saved(
      typed(clean(), TYPED),
      summary({ version: 2, digest: "digest-own" }),
      { body: TYPED, label: LABEL },
    );

  it("says that it changed, and holds the approval until the owner has seen it", () => {
    const state = loaded(autosaved(), {
      ...rewritten,
      version: 3,
      state: "ready_for_review",
    });
    expect(state.body).toBe(rewritten.body);
    expect(state.notice).toBe("changed");
    expect(state.unseen).toBe(true);
    expect(noticeParts(state, state.server!)).toEqual(["text"]);
  });

  it("says nothing when only the state moved, or when the owner wrote it", () => {
    const own = autosaved();
    const moved = loaded(own, {
      ...own.server!,
      version: 3,
      state: "ready_for_review",
      lastEditedBy: "assistant",
    });
    expect(moved.notice).toBeNull();
    const elsewhere = loaded(own, {
      ...rewritten,
      version: 3,
      lastEditedBy: "owner",
    });
    expect(elsewhere.notice).toBeNull();
  });
});

describe("draftReducer: saving", () => {
  it("takes the server version of a save and stays clean when nothing was typed meanwhile", () => {
    const saving = step(typed(clean(), "Sent text"), "saveStarted");
    const next = saved(saving, summary({ version: 2 }), {
      body: "Sent text",
      label: LABEL,
    });
    expect(next.server?.version).toBe(2);
    expect(next.server?.body).toBe("Sent text");
    expect(next.saving).toBe(false);
    expect(next.dirty).toBe(false);
  });

  it("stays dirty when the owner typed during the save", () => {
    const saving = step(typed(clean(), "Sent text"), "saveStarted");
    const during = typed(saving, "Sent text, and more");
    const next = saved(during, summary({ version: 2 }), {
      body: "Sent text",
      label: LABEL,
    });
    expect(next.server?.body).toBe("Sent text");
    expect(next.body).toBe("Sent text, and more");
    expect(next.dirty).toBe(true);
    expect(next.saving).toBe(false);
  });

  it("empties the editor when the saved draft is cancelled or closed", () => {
    const saving = step(clean(), "saveStarted");
    for (const gone of [
      summary({ state: "cancelled", version: 3 }),
      summary({ closed_at: AT, version: 3 }),
    ]) {
      const next = saved(saving, gone, undefined);
      expect(next.body).toBe("");
      expect(next.label).toBe("");
      expect(next.server).toBeNull();
      expect(next.dirty).toBe(false);
      expect(next.saving).toBe(false);
    }
  });

  it("stops saving and marks stale when the save names an old version", () => {
    const saving = step(typed(clean(), "Mine"), "saveStarted");
    const next = step(saving, "saveStale");
    expect(next.saving).toBe(false);
    expect(next.stale).toBe(true);
    expect(next.body).toBe("Mine");
  });
});

describe("draftReducer: a stale save that names the current version", () => {
  const refused = () =>
    draftReducer(step(typed(clean(), "Mine"), "saveStarted"), {
      type: "saveStale",
      currentVersion: 3,
    });

  it("remembers the version and reads again instead of showing an older copy as Claude's", () => {
    const next = refused();
    expect(next.stale).toBe(true);
    expect(next.atLeast).toBe(3);
    // A read of version 2 is older than the server said: no conflict is made of it.
    const old = loaded(next, later("Older"));
    expect(old.conflict).toBeNull();
    expect(old.stale).toBe(true);
    expect(old.atLeast).toBeUndefined();
    expect(old.body).toBe("Mine");
  });

  it("makes the conflict of a read that has reached that version", () => {
    const current = server({
      version: 3,
      digest: "digest-3",
      body: "Claude's",
    });
    const next = loaded(refused(), current);
    expect(next.conflict).toEqual(current);
    expect(next.atLeast).toBeUndefined();
    expect(next.body).toBe("Mine");
  });

  it("works as before when the refusal names no version", () => {
    const next = step(step(typed(clean(), "Mine"), "saveStarted"), "saveStale");
    expect(next.atLeast).toBeUndefined();
    expect(loaded(next, later("Claude's")).conflict?.body).toBe("Claude's");
  });
});

describe("draftReducer: summary", () => {
  it("ignores a summary with the same version and digest as the server copy", () => {
    const start = clean();
    expect(seen(start, summary({ version: 1, digest: "digest-1" }))).toBe(
      start,
    );
  });

  it("sets stale on a newer summary of the held draft", () => {
    const start = clean();
    const next = seen(start, summary({ version: 2, digest: "digest-2" }));
    expect(next.stale).toBe(true);
    expect(next.server).toBe(start.server);
  });

  it("sets stale when the version is the same but the digest differs", () => {
    const next = seen(clean(), summary({ version: 1, digest: "digest-other" }));
    expect(next.stale).toBe(true);
  });

  it("ignores a summary older than the server copy", () => {
    const start = clean(server({ version: 3, digest: "digest-3" }));
    expect(seen(start, summary({ version: 2, digest: "digest-old" }))).toBe(
      start,
    );
  });

  it("ignores a summary while a save is out", () => {
    const saving = step(clean(), "saveStarted");
    const next = seen(saving, summary());
    expect(next).toBe(saving);
    expect(next.stale).toBe(false);
  });

  it("ignores a summary that matches the conflict the owner has not decided", () => {
    const start = conflicted();
    expect(seen(start, summary())).toBe(start);
  });
});

describe("draftReducer: keepMine and takeTheirs", () => {
  it("keepMine moves the conflict to the server copy and stays dirty", () => {
    const start = conflicted();
    const next = step(start, "keepMine");
    expect(next.server).toEqual(start.conflict);
    expect(next.conflict).toBeNull();
    expect(next.dirty).toBe(true);
    expect(next.body).toBe("My words");
  });

  it("the next save after keepMine names Claude's version and sends the owner's text", () => {
    expect(saveWrite(step(conflicted(), "keepMine"), ITEM_ID)).toEqual({
      draftId: DRAFT_ID,
      expectedVersion: 2,
      text: { body: "My words", label: LABEL },
    });
  });

  it("takeTheirs replaces the text and label with Claude's copy and clears dirty", () => {
    const start = conflicted();
    const next = step(start, "takeTheirs");
    expect(next.body).toBe("Claude's words");
    expect(next.label).toBe(LABEL);
    expect(next.server).toEqual(start.conflict);
    expect(next.dirty).toBe(false);
    expect(next.conflict).toBeNull();
  });

  it("changes nothing without a conflict", () => {
    const start = clean();
    expect(step(start, "keepMine")).toBe(start);
    expect(step(start, "takeTheirs")).toBe(start);
  });
});

describe("saveWrite", () => {
  it("without a server draft names the matter and sends the text, with a state if asked", () => {
    const start = typed(EMPTY_EDITOR, "New reply");
    expect(saveWrite(start, ITEM_ID)).toEqual({
      itemId: ITEM_ID,
      text: { body: "New reply", label: "" },
    });
    expect(saveWrite(start, ITEM_ID, "ready_for_review")).toEqual({
      itemId: ITEM_ID,
      text: { body: "New reply", label: "" },
      state: "ready_for_review",
    });
  });

  it("with a clean server draft names the draft and its version, and no text", () => {
    const write = saveWrite(clean(), ITEM_ID);
    expect(write).toEqual({ draftId: DRAFT_ID, expectedVersion: 1 });
    expect(write).not.toHaveProperty("text");

    const stateOnly = saveWrite(clean(), ITEM_ID, "cancelled");
    expect(stateOnly).toEqual({
      draftId: DRAFT_ID,
      expectedVersion: 1,
      state: "cancelled",
    });
    expect(stateOnly).not.toHaveProperty("text");
  });

  it("with a server draft and dirty text includes the text", () => {
    expect(saveWrite(typed(clean(), "Edited"), ITEM_ID)).toEqual({
      draftId: DRAFT_ID,
      expectedVersion: 1,
      text: { body: "Edited", label: LABEL },
    });
  });
});

describe("shouldAutosave", () => {
  const dirty = typed(clean(), "Edited");

  it("is true for a dirty editor that is idle, without conflict or stale", () => {
    expect(shouldAutosave(dirty)).toBe(true);
  });

  it("is false for a clean editor", () => {
    expect(shouldAutosave(clean())).toBe(false);
  });

  it("is false while a save is out", () => {
    expect(shouldAutosave(step(dirty, "saveStarted"))).toBe(false);
  });

  it("is false during a conflict", () => {
    const start = loaded(dirty, later("Claude's"));
    expect(start.conflict).not.toBeNull();
    expect(shouldAutosave(start)).toBe(false);
  });

  it("is false when the editor is stale, from a failed save or from a summary", () => {
    expect(shouldAutosave(step(dirty, "saveStale"))).toBe(false);
    expect(shouldAutosave(seen(dirty, summary()))).toBe(false);
  });
});

describe("openDraft", () => {
  it("skips cancelled and closed drafts and takes the open one with its text", () => {
    const picked = openDraft([
      draftRecord({ id: uuid(201), state: "cancelled", body: "Old" }),
      draftRecord({ id: uuid(202), closed_at: AT, body: "Closed" }),
      draftRecord({
        id: uuid(203),
        version: 4,
        digest: "digest-4",
        body: "Open",
      }),
    ]);
    expect(picked).toEqual({
      id: uuid(203),
      version: 4,
      digest: "digest-4",
      state: "editing",
      lastEditedBy: "owner",
      updatedAt: AT,
      body: "Open",
      label: LABEL,
      ...NO_DESTINATION,
    });
  });

  it("returns null when every draft is cancelled or closed, or there are none", () => {
    expect(
      openDraft([
        draftRecord({ state: "cancelled" }),
        draftRecord({ closed_at: AT }),
      ]),
    ).toBeNull();
    expect(openDraft([])).toBeNull();
  });
});

describe("the draft's card form and its save line", () => {
  it("is a draft while written and ready once Claude or the owner says so", () => {
    expect(draftForm("editing")).toBe("draft");
    expect(draftForm("ready_for_review")).toBe("ready");
  });

  it("says saved, unsaved, saving or failed, and nothing while a conflict waits for a choice", () => {
    expect(saveLine(EMPTY_EDITOR)).toBeNull();
    expect(saveLine(clean())).toBe("saved");
    const dirty = typed(clean(), "Edited");
    expect(saveLine(dirty)).toBe("unsaved");
    expect(saveLine({ ...dirty, saving: true })).toBe("saving");
    expect(saveLine({ ...dirty, failed: true })).toBe("failed");
    // A refused write that turned into a conflict is not a failure: the line is empty, not red.
    expect(
      saveLine({ ...dirty, failed: true, conflict: server({ version: 2 }) }),
    ).toBeNull();
  });
});

describe("draftReducer: an approval the draft has lost", () => {
  const approved = server({
    state: "approved",
    digest: "digest-approved",
    recipients: ["anna@example.org"],
    subject: "Offer",
    approvalEndsAt: "2026-12-02T10:00:00.000Z",
  });

  /** The server's mark of the approval a change took (apply_draft_change): when, and the parts that change touched. */
  const mark = {
    at: "2026-12-01T10:05:00.000Z",
    parts: ["recipients"],
  } as const;

  it("reads the server's mark from a summary, in the letter's order and words", () => {
    expect(
      withdrawnOf(
        summary({
          approval_withdrawn_at: mark.at,
          approval_withdrawn_fields: ["body", "account", "recipients"],
        }),
      ),
    ).toEqual({ at: mark.at, parts: ["recipients", "from", "text"] });
    expect(withdrawnOf(summary())).toBeNull();
    // A server from before the mark sends neither field.
    expect(withdrawnOf({})).toBeNull();
  });

  it("says a change took the approval from the server's mark alone, as after a reload or on the phone", () => {
    const read = openDraft([
      draftRecord({
        state: "ready_for_review",
        approval_withdrawn_at: mark.at,
        approval_withdrawn_fields: ["recipients"],
      }),
    ]);
    expect(read?.withdrawn).toEqual(mark);
    const editor = clean(read as ServerDraft);
    expect(editor).toMatchObject({ notice: null, changes: [] });
    expect(draftNotice(editor, read as ServerDraft)).toBe("withdrawn");
    expect(noticeParts(editor, read as ServerDraft)).toEqual(["recipients"]);
    // Typing does not take the server's mark away: only the next approval does.
    expect(draftNotice(typed(editor, "New words"), read as ServerDraft)).toBe(
      "withdrawn",
    );
  });

  it("says that the draft changed when an approved copy changed and the server keeps no mark", () => {
    // The approval was taken back first (on another device), then the text changed.
    const changed = server({
      version: 2,
      digest: "digest-2",
      recipients: ["anna@example.org", "board@example.org"],
      subject: "Offer",
    });
    const next = loaded(clean(approved), changed);
    expect(next.notice).toBe("changed");
    expect(draftNotice(next, changed)).toBe("changed");
    expect(noticeParts(next, changed)).toEqual(["recipients"]);
  });

  it("adds what this screen saw a second change touch to the server's parts", () => {
    const first = server({
      version: 2,
      digest: "digest-2",
      recipients: ["board@example.org"],
      subject: "Offer",
      withdrawn: mark,
    });
    const seenFirst = loaded(clean(approved), first);
    expect(seenFirst.changes).toEqual(["recipients"]);
    const second = server({
      version: 3,
      digest: "digest-3",
      recipients: ["board@example.org"],
      subject: "Offer, again",
      state: "ready_for_review",
      withdrawn: mark,
    });
    const next = loaded(seenFirst, second);
    expect(next.changes).toEqual(["recipients", "subject"]);
    expect(draftNotice(next, second)).toBe("withdrawn");
    expect(noticeParts(next, second)).toEqual(["recipients", "subject"]);
  });

  it("names nothing when the same copy is read again, and forgets once it is approved again", () => {
    const same = loaded(clean(approved), approved);
    expect(same).toMatchObject({ notice: null, changes: [] });
    const lost = server({
      version: 2,
      digest: "digest-2",
      recipients: ["anna@example.org"],
      subject: "Offer",
      body: "Other words",
      withdrawn: { at: mark.at, parts: ["text"] },
    });
    const withdrawn = loaded(clean(approved), lost);
    expect(withdrawn.changes).toEqual(["text"]);
    // The next approval clears the server's mark.
    const approvedAgain = server({
      version: 3,
      digest: "digest-2",
      recipients: ["anna@example.org"],
      subject: "Offer",
      body: "Other words",
      state: "approved",
    });
    const again = loaded(withdrawn, approvedAgain);
    expect(again).toMatchObject({ notice: null, changes: [] });
    expect(draftNotice(again, approvedAgain)).toBeNull();
  });

  it("names who was added and removed against the approved copy, through later reads and typing, until approved again", () => {
    const lost = server({
      version: 2,
      digest: "digest-2",
      recipients: ["Anna <ANNA@example.org>", "Bo <bo@example.org>"],
      subject: "Offer",
      state: "ready_for_review",
      withdrawn: mark,
    });
    const first = loaded(clean(approved), lost);
    expect(first.approvedRecipients).toEqual(["anna@example.org"]);
    // The same address with a name and in other case is no change.
    expect(recipientChange(first, lost)).toEqual({
      added: ["Bo <bo@example.org>"],
      removed: [],
    });
    // A second change under the same lost approval is still compared with the approved copy.
    const second = server({
      ...lost,
      version: 3,
      digest: "digest-3",
      recipients: ["Bo <bo@example.org>"],
    });
    // Typing changes no recipient: who was added still shows.
    expect(recipientChange(typed(first, "New words"), lost)).toEqual(
      recipientChange(first, lost),
    );
    const after = loaded(first, second);
    expect(recipientChange(after, second)).toEqual({
      added: ["Bo <bo@example.org>"],
      removed: ["anna@example.org"],
    });
    // Approved again: nothing is named any more.
    const approvedAgain = server({
      ...second,
      version: 4,
      state: "approved",
      withdrawn: null,
    });
    const again = loaded(after, approvedAgain);
    expect(again.approvedRecipients).toBeNull();
    expect(recipientChange(again, approvedAgain)).toBeNull();
  });

  it("names who changed from the recipients the server kept, and prefers what this screen saw", () => {
    const named = {
      ...mark,
      recipients: { added: ["bo@example.org"], removed: ["anna@example.org"] },
    };
    const read = server({
      recipients: ["bo@example.org"],
      state: "ready_for_review",
      withdrawn: named,
    });
    // A fresh read names them: after a reload nothing was held on this screen.
    expect(recipientChange(clean(read), read)).toEqual(named.recipients);
    // Approved again: the server's mark is gone, and so are the names.
    expect(
      recipientChange(clean(read), {
        ...read,
        state: "approved",
        withdrawn: null,
      }),
    ).toBeNull();
    // The server names nobody (an empty trace, or none): only that the recipients changed.
    const empty = server({
      ...read,
      withdrawn: mark,
    });
    expect(recipientChange(clean(empty), empty)).toBeNull();
  });

  it("reads the recipients of a withdrawn approval from the full draft, and none from an empty trace", () => {
    const recipients = { added: ["Bo <bo@example.org>"], removed: [] };
    const lost = {
      approval_withdrawn_at: "2026-12-01T10:05:00.000Z",
      approval_withdrawn_fields: ["recipients" as const],
    };
    expect(
      withdrawnOf({ ...lost, approval_withdrawn_recipients: recipients })
        ?.recipients,
    ).toEqual(recipients);
    expect(
      withdrawnOf({
        ...lost,
        approval_withdrawn_recipients: { added: [], removed: [] },
      })?.recipients,
    ).toBeUndefined();
    expect(withdrawnOf(lost)?.recipients).toBeUndefined();
  });

  it("does not know who changed from a fresh read: only that the recipients did", () => {
    const read = server({
      recipients: ["bo@example.org"],
      state: "ready_for_review",
      withdrawn: mark,
    });
    const editor = clean(read);
    expect(draftNotice(editor, read)).toBe("withdrawn");
    expect(noticeParts(editor, read)).toEqual(["recipients"]);
    expect(recipientChange(editor, read)).toBeNull();
  });
});

describe("draftReducer: a change that comes while the owner confirms", () => {
  const ready = server({
    state: "ready_for_review",
    recipients: ["anna@example.org"],
    subject: "Offer",
  });
  const moved = server({
    version: 2,
    digest: "digest-2",
    state: "ready_for_review",
    recipients: ["anna@example.org", "Bo <bo@example.org>"],
    subject: "Offer",
  });
  /** The owner taps Approve, and the server refuses it because the draft moved on. */
  const refused = (state: DraftEditor, conflict = true) =>
    draftReducer(
      draftReducer(state, { type: "decideStarted", decision: "approve" }),
      { type: "decideFailed", currentVersion: 2, conflict },
    );

  it("says nothing was approved, and names who was added against the copy under review", () => {
    const next = loaded(refused(clean(ready)), moved);
    expect(next.notice).toBe("interrupted");
    expect(next.refused).toBeNull();
    expect(draftNotice(next, moved)).toBe("interrupted");
    expect(noticeParts(next, moved)).toEqual(["recipients"]);
    expect(recipientChange(next, moved)).toEqual({
      added: ["Bo <bo@example.org>"],
      removed: [],
    });
  });

  it("keeps saying so through a second change, and stops once the owner types", () => {
    const first = loaded(refused(clean(ready)), moved);
    const again = server({
      version: 3,
      digest: "digest-3",
      state: "ready_for_review",
      recipients: ["anna@example.org", "Bo <bo@example.org>"],
      subject: "Offer, again",
    });
    const second = loaded(first, again);
    expect(second.notice).toBe("interrupted");
    expect(second.changes).toEqual(["recipients", "subject"]);
    expect(recipientChange(second, again)?.added).toEqual([
      "Bo <bo@example.org>",
    ]);
    expect(typed(second, "New words").notice).toBeNull();
  });

  it("is a plain change when the approval failed for another reason than the change", () => {
    const next = loaded(refused(clean(ready), false), moved);
    expect(next.notice).toBe("changed");
  });

  it("is a plain change under review when no approval ran into it", () => {
    const next = loaded(clean(ready), moved);
    expect(next.notice).toBe("changed");
    expect(recipientChange(next, moved)?.added).toEqual([
      "Bo <bo@example.org>",
    ]);
  });
});

describe("draftReducer: what the owner has not seen is not approved", () => {
  const OTHER_ID = uuid(102);
  const shown = (state: "ready_for_review" | "approved") => server({ state });
  const other = server({
    id: OTHER_ID,
    state: "ready_for_review",
    body: "Another reply",
  });
  const edited = server({
    version: 2,
    digest: "digest-2",
    state: "ready_for_review",
    body: "Another reply",
  });

  describe.each(["ready_for_review", "approved"] as const)("%s", (state) => {
    it.each([
      ["another draft", { ...other, digest: "digest-9" }],
      ["another draft with the same text and destination", other],
      ["another text", edited],
    ])("says so when %s takes its place", (_, next) => {
      const editor = loaded(clean(shown(state)), next);
      expect(editor.unseen).toBe(true);
      expect(draftNotice(editor, next)).toBe("changed");
    });

    it("asks nothing when the same copy is read again", () => {
      const editor = loaded(clean(shown(state)), shown(state));
      expect(editor).toMatchObject({ unseen: false, notice: null });
    });
  });

  it("asks also when the draft is gone for one read before the next comes", () => {
    const gone = loaded(clean(shown("ready_for_review")), null);
    const editor = loaded(gone, other);
    expect(editor.unseen).toBe(true);
    expect(draftNotice(editor, other)).toBe("changed");
  });

  it("asks when a poll names another draft and the read brings it", () => {
    const polled = seen(
      clean(shown("ready_for_review")),
      summary({ id: OTHER_ID, state: "ready_for_review" }),
    );
    expect(polled.stale).toBe(true);
    expect(loaded(polled, other).unseen).toBe(true);
  });

  it("keeps asking through later reads until the owner says they saw it, or writes", () => {
    const first = loaded(clean(shown("ready_for_review")), other);
    const again = loaded(first, other);
    expect(again.unseen).toBe(true);
    const { id, digest } = other;
    expect(draftReducer(again, { type: "seen", id, digest }).unseen).toBe(
      false,
    );
    expect(typed(again, "My words").unseen).toBe(false);
  });

  it("does not ask about a draft the owner was writing", () => {
    expect(loaded(clean(), later("Claude's words")).unseen).toBe(false);
  });
});

describe("draftReducer: a reply that has left, or was reopened on the way", () => {
  const at = (state: ServerDraft["state"], overrides = {}) =>
    server({ state, ...overrides });

  it.each(["ready_for_review", "approved"] as const)(
    "says nothing when what was %s is then sent as it was",
    (state) => {
      const editor = closed(clean(at(state)), at("sent", { version: 4 }));
      expect(editor).toMatchObject({ unseen: false, notice: null });
    },
  );

  it("says nothing when the approved reply lies as a draft at the service", () => {
    const next = at("provider_draft", { version: 4 });
    const editor = loaded(clean(at("approved")), next);
    expect(editor.unseen).toBe(false);
    expect(draftNotice(editor, next)).toBeNull();
  });

  it.each(["sent", "provider_draft"] as const)(
    "says so when what is %s is not what was shown",
    (state) => {
      const next = at(state, { version: 5, digest: "digest-2" });
      const editor =
        state === "sent"
          ? closed(clean(at("approved")), next)
          : loaded(clean(at("approved")), next);
      expect(editor).toMatchObject({ unseen: true, notice: "changed" });
    },
  );

  it.each(["sent", "provider_draft"] as const)(
    "has nothing to compare with once the %s text is erased",
    (state) => {
      const next = at(state, { version: 5, digest: "none", erased: true });
      const editor =
        state === "sent"
          ? closed(clean(at("approved")), next)
          : loaded(clean(at("approved")), next);
      expect(editor).toMatchObject({ unseen: false, notice: null });
    },
  );

  it("compares with what was last under review, also over a read of it reopened", () => {
    const reopened = loaded(clean(at("ready_for_review")), at("editing"));
    expect(reopened.unseen).toBe(false);
    const next = at("ready_for_review", { version: 3, digest: "digest-3" });
    const editor = loaded(reopened, next);
    expect(editor.unseen).toBe(true);
    expect(draftNotice(editor, next)).toBe("changed");
  });

  it("says nothing when it comes back to review as it was", () => {
    const reopened = loaded(clean(at("ready_for_review")), at("editing"));
    expect(loaded(reopened, at("ready_for_review")).unseen).toBe(false);
  });

  it("counts the text the owner has since written as theirs, not as what was under review", () => {
    const reopened = loaded(clean(at("ready_for_review")), at("editing"));
    const written = typed(reopened, "My words");
    const sent = saved(
      step(written, "saveStarted"),
      summary({ digest: "digest-mine" }),
      { body: "My words", label: LABEL },
    );
    const next = at("ready_for_review", {
      version: 3,
      digest: "digest-mine",
      lastEditedBy: "owner",
    });
    expect(loaded(sent, next).unseen).toBe(false);
    // Claude has put another text in its place before sending it for review.
    const replaced = at("ready_for_review", { version: 3, digest: "digest-3" });
    expect(loaded(sent, replaced)).toMatchObject({
      unseen: true,
      notice: "changed",
    });
  });

  it("takes the owner's word only for the copy that was shown when they gave it", () => {
    const first = at("ready_for_review", { version: 2, digest: "digest-2" });
    const editor = loaded(clean(at("ready_for_review")), first);
    const stale = draftReducer(editor, {
      type: "seen",
      id: DRAFT_ID,
      digest: "digest-1",
    });
    expect(stale.unseen).toBe(true);
  });
});
