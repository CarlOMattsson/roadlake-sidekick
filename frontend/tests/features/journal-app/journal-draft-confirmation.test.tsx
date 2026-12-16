import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { HostToolError } from "@/features/mcp-apps/bridge";
import { journalSv } from "@/features/journal-app/labels";
import {
  OFFERTEN,
  renderDraft,
  transportMock,
} from "@tests/helpers/journal-app-fixtures";

// The phone asks for the owner's fingerprint before a draft is put aside or saved (ADR-016). When that gives no yes
// nothing was sent, and the draft says so with its own sentence, not the generic failure, and offers no retry.

describe("journal draft: the phone's confirmation gave no yes", () => {
  it("says nothing was changed when rejecting is declined, with no retry", async () => {
    const user = userEvent.setup();
    const rejectDraft = vi
      .fn()
      .mockRejectedValue(new HostToolError("confirmation_declined"));
    renderDraft(transportMock({ rejectDraft }));
    await screen.findByRole("heading", { level: 2, name: OFFERTEN });

    await user.click(screen.getByRole("button", { name: "Reject draft" }));
    await user.click(screen.getByRole("button", { name: "Yes, reject draft" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Not confirmed. Nothing was changed.",
    );
    expect(screen.queryByText(/Couldn’t save/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Try again" }),
    ).not.toBeInTheDocument();
  });

  it("says it in Swedish when saving is declined", async () => {
    const user = userEvent.setup();
    const finalizeDraft = vi
      .fn()
      .mockRejectedValue(new HostToolError("confirmation_declined"));
    renderDraft(transportMock({ finalizeDraft }), journalSv);
    await screen.findByRole("heading", { level: 2, name: OFFERTEN });

    await user.click(screen.getByRole("button", { name: journalSv.finalize }));
    // Suggestions are undecided, so the confirmation offers saving without them.
    await user.click(
      screen.getByRole("button", { name: journalSv.saveWithoutThem }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Inte bekräftat. Inget har ändrats.",
    );
    expect(screen.queryByText(journalSv.saveFailed)).not.toBeInTheDocument();
  });

  it("says the phone has no screen lock when it cannot ask", async () => {
    const user = userEvent.setup();
    const rejectDraft = vi
      .fn()
      .mockRejectedValue(new HostToolError("confirmation_unavailable"));
    renderDraft(transportMock({ rejectDraft }), journalSv);
    await screen.findByRole("heading", { level: 2, name: OFFERTEN });

    await user.click(screen.getByRole("button", { name: journalSv.reject }));
    await user.click(screen.getByRole("button", { name: journalSv.rejectYes }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Telefonen saknar skärmlås. Lägg in ett för att kunna bekräfta.",
    );
  });
});
