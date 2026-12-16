import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { openLinkedRowMenu } from "@tests/helpers/linked-row-menu-helpers";
import {
  aiStep,
  aiTransport,
  ownerStep,
  serverPlan,
} from "@tests/helpers/ai-plan-fixtures";
import {
  anna,
  contactRoot,
  openEdit,
  rootTask,
  taskA,
  transport,
} from "@tests/helpers/work-app-fixtures";
import { describe, expect, it, vi } from "vitest";
import { HostToolError } from "@/features/mcp-apps/bridge";
import { confirmationText } from "@/features/mcp-apps/ui/confirmation-text";
import { aiLabelsEn, aiLabelsSv } from "@/features/work-app/ai/ai-labels";
import { WriteNotice } from "@/features/work-app/shared/manage-controls";
import {
  manageLabelsEn,
  manageLabelsSv,
} from "@/features/work-app/shared/manage-labels";
import { workEn, workSv } from "@/features/work-app/shared/labels";
import { WriteFailureRow } from "@/features/work-app/shared/write-failure-row";
import { failureState } from "@/features/work-app/view/parts/frame-types";
import { WriteStatus } from "@/features/work-app/view/parts/write-status";
import { WorkView } from "@/features/work-app/view/work-view";
import { createRef } from "react";

/*
 * A call the phone refused because the owner's confirmation (fingerprint or screen lock) gave no yes shows its own
 * sentence in the Work room, with no retry: nothing was sent, so the owner just does it again. The views run in jsdom
 * with a simulated host; this is not a real Claude or Android host.
 */

const DECLINED_SV = "Inte bekräftat. Inget har ändrats.";
const DECLINED_EN = "Not confirmed. Nothing was changed.";
const NO_LOCK_SV =
  "Telefonen saknar skärmlås. Lägg in ett för att kunna bekräfta.";

describe("the shared failure rows", () => {
  it("WriteFailureRow: declined says the sentence in Swedish and English, with no retry", () => {
    for (const [labels, sentence] of [
      [workSv, DECLINED_SV],
      [workEn, DECLINED_EN],
    ] as const) {
      const { unmount } = render(
        <WriteFailureRow
          failure="declined"
          failedMessage={labels.taskCreateFailed}
          labels={labels}
          onRetry={vi.fn()}
        />,
      );
      expect(screen.getByRole("alert")).toHaveTextContent(sentence);
      expect(screen.queryByText(labels.taskCreateFailed)).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
      unmount();
    }
  });

  it("WriteFailureRow: no screen lock has its own sentence and no retry", () => {
    render(
      <WriteFailureRow
        failure="no_lock"
        failedMessage={workSv.taskCreateFailed}
        labels={workSv}
        onRetry={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(NO_LOCK_SV);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("WriteNotice: declined says the sentence in the list's locale, with no retry", () => {
    for (const [labels, sentence] of [
      [manageLabelsSv, DECLINED_SV],
      [manageLabelsEn, DECLINED_EN],
    ] as const) {
      const { unmount } = render(
        <WriteNotice
          failure="declined"
          labels={labels}
          onReload={vi.fn()}
          onRetry={vi.fn()}
        />,
      );
      expect(screen.getByRole("alert")).toHaveTextContent(sentence);
      expect(screen.queryByText(labels.failed)).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
      unmount();
    }
  });

  it("a frame write the confirmation refused becomes `unconfirmed`, shown by WriteStatus without a retry", () => {
    const write = failureState(
      new HostToolError("confirmation_declined"),
      "write",
    );
    expect(write).toEqual({ kind: "unconfirmed", refusal: "declined" });
    render(
      <WriteStatus
        write={write}
        conflict="x"
        onReload={vi.fn()}
        banner={createRef()}
        labels={workSv}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(DECLINED_SV);
    expect(screen.queryByRole("button")).toBeNull();
    // Any other failure of a write stays the generic one the frame's own row names.
    expect(failureState(new Error("down"), "write")).toEqual({
      kind: "failed",
      action: "write",
    });
  });
});

describe("the guarded Work calls", () => {
  it("approve_ai_plan: the approval line says the sentence in Swedish, offers no retry and keeps the button", async () => {
    const user = userEvent.setup();
    const approveAiPlan = vi
      .fn()
      .mockRejectedValue(new HostToolError("confirmation_declined"));
    render(
      <WorkView
        transport={aiTransport({ approveAiPlan })}
        initial={{ kind: "task", id: taskA.id }}
        labels={workSv}
      />,
    );
    await user.click(
      await screen.findByRole("button", { name: aiLabelsSv.approve }),
    );
    expect(await screen.findByText(DECLINED_SV)).toBeInTheDocument();
    expect(screen.queryByText(aiLabelsSv.approveFailed)).toBeNull();
    expect(screen.queryByRole("button", { name: /försök igen/i })).toBeNull();
    // Nothing was sent: the owner presses the same button again.
    expect(
      screen.getByRole("button", { name: aiLabelsSv.approve }),
    ).toBeEnabled();
  });

  it("approve_ai_plan: a phone without a screen lock says so", async () => {
    const user = userEvent.setup();
    const approveAiPlan = vi
      .fn()
      .mockRejectedValue(new HostToolError("confirmation_unavailable"));
    render(rootTask(aiTransport({ approveAiPlan })));
    await user.click(
      await screen.findByRole("button", { name: aiLabelsEn.approve }),
    );
    expect(
      await screen.findByText(confirmationText("no_lock", "en-GB")),
    ).toBeInTheDocument();
    expect(screen.queryByText(aiLabelsEn.approveFailed)).toBeNull();
  });

  it("run_ai_plan: the line says the sentence, no Try again, and Kör stays so the owner presses it again", async () => {
    const user = userEvent.setup();
    const runAiPlan = vi
      .fn()
      .mockRejectedValueOnce(new HostToolError("confirmation_declined"))
      .mockResolvedValue({ plan: serverPlan() });
    render(
      <WorkView
        transport={aiTransport(
          {
            getAiPlan: vi.fn().mockResolvedValue({ plan: serverPlan() }),
            runAiPlan,
          },
          [ownerStep, { ...aiStep, ai_status: "ready" as const }],
        )}
        initial={{ kind: "task", id: taskA.id }}
        labels={workSv}
      />,
    );
    await user.click(
      await screen.findByRole("button", { name: aiLabelsSv.run }),
    );
    expect(await screen.findByText(DECLINED_SV)).toBeInTheDocument();
    expect(screen.queryByText(aiLabelsSv.runRefused.failed)).toBeNull();
    expect(screen.queryByRole("button", { name: /försök igen/i })).toBeNull();
    const again = screen.getByRole("button", { name: aiLabelsSv.run });
    // The second press is a run of its own with a fresh key, and it clears the line.
    await user.click(again);
    expect(runAiPlan).toHaveBeenCalledTimes(2);
    expect(runAiPlan.mock.calls[1]?.at(-1)).not.toBe(
      runAiPlan.mock.calls[0]?.at(-1),
    );
    expect(screen.queryByText(DECLINED_SV)).toBeNull();
  });

  it("unlink_contact_from_task: the notice under the list says the sentence, and the row keeps its link", async () => {
    const user = userEvent.setup();
    const unlink = vi
      .fn()
      .mockRejectedValue(new HostToolError("confirmation_declined"));
    render(rootTask(transport({ unlinkContactFromTask: unlink })));
    const row = (
      await screen.findByRole("button", { name: anna.display_name })
    ).closest("li") as HTMLElement;
    await user.click(await openLinkedRowMenu(row));
    expect(await screen.findByRole("alert")).toHaveTextContent(DECLINED_EN);
    expect(screen.queryByText(manageLabelsEn.failed)).toBeNull();
    expect(screen.queryByRole("button", { name: workEn.retry })).toBeNull();
    expect(within(row).queryByRole("status")).toBeNull();
  });

  it("remove_contact_alias: the Contact's status line says the sentence, with no retry", async () => {
    const user = userEvent.setup();
    const alias = {
      id: "019f0000-0000-7000-8000-0000000000f1",
      value: "Annan A",
      created_at: "2026-10-25T10:00:00Z",
    };
    const removeContactAlias = vi
      .fn()
      .mockRejectedValue(new HostToolError("confirmation_declined"));
    const work = transport({
      getContactContext: vi.fn().mockResolvedValue({
        contact: { ...anna, aliases: [alias] },
        projects: { items: [], next_cursor: null },
        tasks: { items: [], next_cursor: null },
      }),
      removeContactAlias,
    });
    render(contactRoot(work));
    await openEdit(user);
    await user.click(
      await screen.findByRole("button", {
        name: workEn.removeAliasFor(alias.value),
      }),
    );
    await user.click(
      screen.getByRole("button", { name: workEn.confirmChange }),
    );
    expect(await screen.findByText(DECLINED_EN)).toBeInTheDocument();
    expect(screen.queryByText(workEn.contactSaveFailed)).toBeNull();
    expect(screen.queryByRole("button", { name: workEn.retry })).toBeNull();
  });
});
