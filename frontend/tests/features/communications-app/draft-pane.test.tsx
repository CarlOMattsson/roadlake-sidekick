import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DraftDiff } from "@/features/communications-app/draft-diff";
import { DraftCard } from "@/features/communications-app/draft-card";
import { DraftPane } from "@/features/communications-app/draft-pane";
import {
  EMPTY_EDITOR,
  editorFrom,
  type DraftEditor,
} from "@/features/communications-app/draft-state";
import { type ServerDraft } from "@/features/communications-app/server-draft";
import {
  communicationsEn,
  communicationsSv,
} from "@/features/communications-app/labels";
import { beginHandover } from "@/features/mcp-apps/handover";
import { resetUncertainWritesForTest } from "@/features/mcp-apps/uncertain-writes";
import { NO_DESTINATION } from "./draft-fixtures";
import type { DraftEditorApi } from "@/features/communications-app/use-draft-editor";

// The draft's parts in jsdom (design 2.5): the card, the editor, the conflict and the ⋯. Synthetic text, no personal data.

afterEach(cleanup);

const sv = communicationsSv;

/** Past the time a tap must wait after the state on screen changed. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 650));

function server(overrides: Partial<ServerDraft> = {}): ServerDraft {
  return {
    id: "019f1000-0000-7000-8000-00000000d001",
    version: 1,
    digest: "1".repeat(64),
    state: "editing",
    lastEditedBy: "assistant",
    updatedAt: new Date().toISOString(),
    body: "Hej! Tack för offerten. Vi återkommer efter mötet på torsdag.",
    label: "Projektgruppen, e-post",
    ...NO_DESTINATION,
    ...overrides,
  };
}

/** The line under the heading that says where the draft stands. */
const standing = () =>
  document.querySelector(".comm-draft__meta")?.textContent ?? "";

function api(editor: DraftEditor): DraftEditorApi {
  return {
    editor,
    type: vi.fn(),
    save: vi.fn(),
    head: { form: null, dirty: false, lost: null, open: vi.fn() },
    decide: vi.fn(),
    keepMine: vi.fn(),
    takeTheirs: vi.fn(),
    seen: vi.fn(),
    summary: vi.fn(),
    uncertain: undefined,
    check: "idle",
    checkDecision: vi.fn(),
    retryDecision: vi.fn(),
  };
}

describe("the draft's card", () => {
  it("puts the recipient over the text and says the state and who wrote last, and the whole card opens it", async () => {
    const onOpen = vi.fn();
    render(
      <DraftCard
        labels={sv}
        draft={server({ state: "ready_for_review" })}
        onOpen={onOpen}
      />,
    );
    const card = screen.getByRole("button", { name: /Svarsutkast/ });
    const parts = [...card.children].map((part) => part.textContent ?? "");
    const to = parts.findIndex(
      (text) => text === "Till Projektgruppen, e-post",
    );
    const text = parts.findIndex((t) => t.startsWith("Hej! Tack"));
    expect(to).toBeGreaterThan(-1);
    expect(text).toBeGreaterThan(to);
    expect(card.querySelector("strong")?.textContent).toBe("Att granska");
    expect(card.textContent).toMatch(/Claude skrev \d\d:\d\d/);
    expect(card.dataset.form).toBe("ready");
    await userEvent.click(card);
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it.each([
    [communicationsSv, "Granska igen"],
    [communicationsEn, "Review again"],
  ] as const)(
    "says a change took the approval, and when, from the server's mark alone (%#)",
    (labels, state) => {
      // Now, so the line says the time alone (an earlier day would add its date).
      const at = new Date().toISOString();
      render(
        <DraftCard
          labels={labels}
          draft={server({
            state: "ready_for_review",
            withdrawn: { at, parts: ["recipients"] },
          })}
          onOpen={vi.fn()}
        />,
      );
      const foot = document.querySelector(".comm-paper__state");
      expect(foot?.querySelector("strong")?.textContent).toBe(state);
      expect(foot?.textContent).toMatch(
        new RegExp(`^${state} · (ändrat|changed) \\d\\d[:.]\\d\\d$`),
      );
    },
  );

  it.each([
    ["unknown", "Inväntar besked", false],
    ["in_progress", "Inväntar besked", false],
    ["not_done", "Att granska", true],
  ] as const)(
    "says a decision with an open outcome instead of the state as last read (%s)",
    (state, word, review) => {
      render(
        <DraftCard
          labels={sv}
          draft={server({ state: "ready_for_review" })}
          uncertain={{
            operation: "decide_communication_draft",
            key: "k-1",
            object: "019f1000-0000-7000-8000-00000000a001",
            action: "approve",
            at: 0,
            state,
            checking: false,
            checkFailed: false,
          }}
          onOpen={vi.fn()}
        />,
      );
      const foot = document.querySelector(".comm-paper__state");
      expect(foot?.querySelector("strong")?.textContent).toBe(word);
      // No review is offered on the card while the outcome is open.
      expect(screen.queryByText("Granska utkast") !== null).toBe(review);
    },
  );

  it("names a missing recipient rather than leaving the line out", () => {
    render(
      <DraftCard
        labels={communicationsEn}
        draft={server({ label: "", lastEditedBy: "owner" })}
        onOpen={() => undefined}
      />,
    );
    expect(screen.getByText("No recipient yet")).toBeTruthy();
    expect(screen.getByText("Draft")).toBeTruthy();
    expect(screen.getByRole("button").textContent).toMatch(/You wrote/);
  });
});

describe("whose move an approved reply is, on its card", () => {
  const approved = server({
    state: "approved",
    provider: "gmail",
    mode: "provider_draft",
  });
  const drafted = { ...approved, state: "provider_draft" as const };
  const next = () => document.querySelector(".comm-paper__next")?.textContent;
  const card = (
    draft: ServerDraft,
    more: { resolved?: boolean; news?: "fetching" | "unknown" } = {},
  ) => {
    cleanup();
    render(<DraftCard labels={sv} draft={draft} onOpen={vi.fn()} {...more} />);
  };
  afterEach(() => resetUncertainWritesForTest());

  it("is the owner's until the instruction is copied, and again when the draft lies at the service", () => {
    card(approved);
    expect(next()).toBe("Din tur: be Claude lägga utkastet");
    beginHandover(`reply:${approved.id}`, "x");
    card(approved);
    expect(next()).toMatch(
      /^Kopierat till Claude \d\d:\d\d\. Inget besked än\.$/,
    );
    card(drafted);
    expect(next()).toBe("Din tur: skicka det från Gmail");
  });

  it("is not said for a resolved matter, a draft still being reviewed, or while the latest is not known", () => {
    card(drafted, { resolved: true });
    expect(next()).toBeUndefined();
    card(server({ state: "ready_for_review" }));
    expect(next()).toBeUndefined();
    card(approved, { news: "unknown" });
    expect(next()).toBeUndefined();
    expect(screen.getByText("Oklart om utkastet sparades")).toBeTruthy();
  });
});

describe("the draft editor", () => {
  it("has no primary and no discard beside the text: the owner's choice is tertiary and discarding is in ⋯", async () => {
    const draft = api(editorFrom(server()));
    const { container } = render(<DraftPane labels={sv} draft={draft} />);
    expect(container.querySelector(".sk-btn--primary")).toBeNull();
    expect(screen.queryByRole("button", { name: "Kasta utkastet" })).toBeNull();
    const ready = screen.getByRole("button", { name: "Markera som klart" });
    expect(ready.className).toContain("sk-btn--quiet");
    await userEvent.click(ready);
    expect(draft.save).toHaveBeenCalledWith("ready_for_review");
    expect(screen.getByText("Sparat")).toBeTruthy();
    expect(standing()).toMatch(/^Utkast · Claude skrev \d\d:\d\d$/);
    expect(
      screen.getByText(
        "Inget skickas härifrån. Du godkänner svaret här när det är klart. Claude skickar det via din koppling när du ber om det.",
      ),
    ).toBeTruthy();
    // The recipient field stands over the text.
    const to = screen.getByLabelText("Till");
    const body = screen.getByLabelText("Text");
    expect(
      to.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("offers Edit once the draft is ready to review", async () => {
    const draft = api(editorFrom(server({ state: "ready_for_review" })));
    render(<DraftPane labels={sv} draft={draft} />);
    expect(standing()).toMatch(/^Att granska · /);
    // The text is read now, not written.
    expect(screen.queryByRole("textbox")).toBeNull();
    await settle();
    await userEvent.click(screen.getByRole("button", { name: "Redigera" }));
    expect(draft.save).toHaveBeenCalledWith("editing");
  });

  it("discards from ⋯ only after the question, which opens on its safe answer", async () => {
    const user = userEvent.setup();
    const draft = api(editorFrom(server()));
    render(
      <DraftPane labels={sv} draft={draft} layer onBack={() => undefined} />,
    );
    const more = screen.getByRole("button", { name: "Fler val för utkastet" });
    await user.click(more);
    await user.click(screen.getByRole("button", { name: "Kasta utkastet" }));
    expect(
      screen.getByText("Kasta utkastet? Det går inte att få tillbaka."),
    ).toBeTruthy();
    const keep = screen.getByRole("button", { name: "Behåll" });
    expect(document.activeElement).toBe(keep);
    await user.click(keep);
    expect(draft.save).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(more);
    await user.click(more);
    await user.click(screen.getByRole("button", { name: "Kasta utkastet" }));
    await user.click(screen.getByRole("button", { name: "Kasta" }));
    expect(draft.save).toHaveBeenCalledWith("cancelled");
  });

  it("has no ⋯ before there is a draft to discard", () => {
    render(<DraftPane labels={sv} draft={api(EMPTY_EDITOR)} />);
    expect(
      screen.queryByRole("button", { name: "Fler val för utkastet" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Skriv utkast" })).toBeTruthy();
  });

  it("shows a failed save with Try again, outside a conflict", async () => {
    const draft = api({
      ...editorFrom(server()),
      body: "Ändrad",
      dirty: true,
      failed: true,
    });
    render(<DraftPane labels={sv} draft={draft} />);
    expect(screen.getByRole("alert").textContent).toContain(sv.saveFailed);
    await userEvent.click(screen.getByRole("button", { name: sv.retry }));
    expect(draft.save).toHaveBeenCalledWith();
  });
});

describe("the conflict", () => {
  const mine =
    "Hej! Tack för offerten. Vi återkommer efter mötet på torsdag. Hälsningar";
  const theirs = server({
    version: 2,
    body: "Hej! Tack för offerten. Vi återkommer senast fredag.",
  });
  const conflicted = (): DraftEditor => ({
    ...editorFrom(server()),
    body: mine,
    dirty: true,
    failed: true,
    conflict: theirs,
  });

  it("shows both texts at once, the difference in Claude's, and no failed save", async () => {
    const draft = api(conflicted());
    render(<DraftPane labels={sv} draft={draft} />);
    expect(screen.getByText("Claude har ändrat utkastet")).toBeTruthy();
    expect(
      screen.getByText("Inget är överskrivet. Välj vilken text som gäller."),
    ).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    const body = screen.getByLabelText<HTMLTextAreaElement>("Text");
    expect(body.value).toBe(mine);
    expect(body.readOnly).toBe(false);
    expect(screen.getByText("Din text · inte sparad")).toBeTruthy();
    // Same recipient on both sides: the choice is about the text, so its field steps aside.
    expect(screen.queryByLabelText("Till")).toBeNull();
    const group = screen.getByRole("group", { name: /^Claudes text · / });
    expect(group.querySelector("del")?.textContent).toContain("torsdag");
    expect(group.querySelector("ins")?.textContent).toContain("senast fredag");
    expect(screen.queryByRole("button", { name: "Visa skillnad" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Behåll min" }));
    expect(draft.keepMine).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole("button", { name: "Ta Claudes" }));
    expect(draft.takeTheirs).toHaveBeenCalledOnce();
  });

  it("keeps the field the owner types in when the conflict arrives", () => {
    const start = api({ ...editorFrom(server()), body: mine, dirty: true });
    const { rerender } = render(<DraftPane labels={sv} draft={start} />);
    const before = screen.getByLabelText("Text");
    rerender(<DraftPane labels={sv} draft={api(conflicted())} />);
    expect(screen.getByLabelText("Text")).toBe(before);
  });

  it("shows the recipient when Claude changed it", () => {
    const draft = api({
      ...conflicted(),
      conflict: { ...theirs, label: "Styrelsen, e-post" },
    });
    render(<DraftPane labels={communicationsEn} draft={draft} />);
    expect(screen.getByLabelText("To")).toBeTruthy();
    const group = screen.getByRole("group", { name: /^Claude’s text · / });
    expect(group.textContent).toContain("Styrelsen");
  });
});

describe("the word difference", () => {
  it("keeps a removed run and an added run apart, and speaks which is which", () => {
    const { container } = render(
      <DraftDiff
        labels={sv}
        mine={{ body: "Hej Anna", label: "" }}
        theirs={server({ body: "Tack Bo", label: "" })}
      />,
    );
    const text = container.querySelector(".comm-diff__text")?.textContent;
    expect(text).toBe("borttaget: Hej Anna tillagt: Tack Bo");
  });
});
