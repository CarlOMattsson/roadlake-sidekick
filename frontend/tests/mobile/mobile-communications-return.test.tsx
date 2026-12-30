// The owner approves a reply on the phone, copies the instruction, does the rest in Claude and comes back: the open
// matter says what the server knows now. The phone has no poll, so only the return can bring it. The native plugin and
// the platform are simulated; this is not a real Android run.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { hasHandover } from "@/features/mcp-apps/handover";
import { resetUncertainWritesForTest } from "@/features/mcp-apps/uncertain-writes";
import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { MobileApp } from "@/mobile/mobile-app";
import type { NativeRequest } from "@/mobile/sidekick-native";
import { fakeNative, ok } from "@tests/helpers/fake-native";
import { letterInView } from "@tests/helpers/in-view";
import { simulatedPlatform } from "@tests/helpers/mobile-platform";
import {
  draftSummary,
  itemRead,
  queue,
  row,
} from "../e2e/communications-fixtures";

/** Said while the step is with Claude and no result is known. */
const HANDED = /^Påbörjat \d\d:\d\d\. Inget besked från Claude än\.$/;
const TOOLS = "/companion/v1/tools/";
const MATTER = "Svara om offerten till föreningen";
const DESTINATION = {
  label: "Anna, e-post",
  provider: "gmail",
  account_label: "Privat",
  delivery_mode: "provider_draft",
};
const REPLY = {
  destination: DESTINATION,
  recipients: ["Anna Andersson <anna.andersson@foreningen.example>"],
  subject: "Offerten för hösten",
  body: "Hej Anna! Vi tar det billigare alternativet.",
};
const APPROVED = {
  ...REPLY,
  version: 4,
  state: "approved",
  approval_expires_at: new Date(Date.now() + 23 * 3_600_000).toISOString(),
};
const DRAFTED = {
  ...REPLY,
  version: 6,
  state: "provider_draft",
  deliveries: [
    {
      id: "019f1000-0000-7000-8000-00000000a001",
      outcome: "drafted",
      evidence: "agent_reported",
      error_code: null,
      started_at: new Date().toISOString(),
      outcome_at: new Date().toISOString(),
      drafted_at: new Date().toISOString(),
      message: null,
    },
  ],
};

type Sent = { expected_version: number };
type Matter = [item: Record<string, unknown>, draft: Record<string, unknown>];

/** The phone with the matter open; `now` is what the server answers from then on (undefined: no answer at all). */
async function openMatter(first: Matter) {
  let matter: Matter | undefined = first;
  // While held, a read is answered with what the server had when it was asked, once the test lets it through.
  let holding: (() => void)[] | undefined;
  let reads = 0;
  const user = userEvent.setup();
  const platform = simulatedPlatform();
  const native = fakeNative((request: NativeRequest) => {
    const name = request.path.startsWith(TOOLS)
      ? request.path.slice(TOOLS.length)
      : undefined;
    const answer = (structured: unknown) =>
      ok({ api_version: "companion.v1", tool: name, structured });
    if (name === "get_communications") return answer(queue);
    if (name === "get_communication_item") {
      reads += 1;
      if (!matter) throw Object.assign(new Error("x"), { code: "network" });
      const data = itemRead(...matter);
      // With the one-shot tickets a paired phone is handed: without them it offers no decision.
      const read = ok({
        api_version: "companion.v1",
        tool: name,
        structured: data,
        tickets: Object.fromEntries(
          ["approve", "revoke"].map((decision) => [
            `decide_communication_draft.${decision}:${data.drafts[0]?.id}`,
            `ticket-${decision}`,
          ]),
        ),
      });
      const held = holding;
      return held
        ? new Promise<typeof read>((resolve) => held.push(() => resolve(read)))
        : read;
    }
    if (name === "save_communication_draft") {
      const { state } = request.body as { state?: string };
      return answer({
        draft: draftSummary({
          ...matter?.[1],
          version: 9,
          ...(state === "cancelled"
            ? { state, closed_at: new Date().toISOString() }
            : {}),
        }),
      });
    }
    // As the server does: a change at another version than the one held is refused.
    if (name === "save_communication_items") {
      const [sent] = (request.body as { items: Sent[] }).items;
      const version = (matter?.[0].version as number | undefined) ?? 1;
      if (sent!.expected_version !== version)
        return { status: 409, body: { code: "conflict" } };
      return answer({
        items: [
          {
            item: row({ ...matter?.[0], version: version + 1 }),
            outcome: "updated",
          },
        ],
      });
    }
    if (name === "decide_communication_draft")
      return answer({
        draft: draftSummary({ ...matter?.[1], state: "approved", version: 9 }),
      });
    if (request.path === "/companion/v1/work/agenda")
      return ok({ items: [], filters: {}, next_cursor: null });
    return { status: 404, body: { code: "not_found" } };
  });
  const rooms = ["work", "communications"];
  native.status.mockResolvedValue({
    paired: true,
    serverHost: "sidekick.example",
    enabledRooms: rooms,
  });
  native.deviceStatus.mockResolvedValue({ paired: true, enabledRooms: rooms });
  render(
    <MobileApp
      transport={new CompanionRoomTransport(native)}
      platform={platform}
      locale="sv"
      native={native}
    />,
  );
  await user.click(await screen.findByRole("button", { name: "Mer" }));
  await user.click(
    await screen.findByRole("button", { name: "Kommunikation" }),
  );
  await user.click(await screen.findByText(MATTER));
  await screen.findByText(/Svarsutkast/);
  return {
    user,
    /** What was sent to a tool, in order. */
    sent: (tool: string) =>
      native.requests.filter((one) => one.path === TOOLS + tool),
    now: (next: Matter | undefined) => {
      matter = next;
    },
    reads: () => reads,
    /** Comes back with the read held: it is out, and carries what the server had when it was asked. */
    comeBackAndHold: async (comeBack: () => void) => {
      const before = reads;
      holding = [];
      comeBack();
      await waitFor(() => expect(reads).toBe(before + 1));
    },
    /** The held reads arrive; later ones are answered at once. */
    releaseReads: async () => {
      const waiting = holding ?? [];
      holding = undefined;
      await act(async () => {
        for (const arrive of waiting) arrive();
        await Promise.resolve();
      });
    },
    /** Back in the foreground, `seconds` after the last read. */
    comeBack: (seconds: number) => {
      vi.spyOn(Date, "now").mockReturnValue(Date.now() + seconds * 1000);
      act(() => platform.resume());
    },
  };
}
const openReply = async (user: ReturnType<typeof userEvent.setup>) => {
  const card = await screen.findByText(/Svarsutkast/);
  await user.click(card.closest("button") ?? card);
};
const stateLine = () =>
  document.querySelector(".comm-draft__meta")?.textContent ?? "";

/** Milliseconds that settle() has moved performance.now() on by. */
let clockOffset = 0;
beforeEach(() => {
  resetUncertainWritesForTest();
  letterInView();
  clockOffset = 0;
  const real = performance.now.bind(performance);
  vi.spyOn(performance, "now").mockImplementation(() => real() + clockOffset);
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe("coming back from Claude to an open reply", () => {
  it("says at once that the draft is saved, also after a short visit, and no longer asks for what is done", async () => {
    const phone = await openMatter([{}, APPROVED]);
    await openReply(phone.user);
    expect(stateLine()).toContain("Godkänt som utkast · Inte sparat än");
    await phone.user.click(
      await screen.findByRole("button", { name: "Be Claude lägga som utkast" }),
    );
    await screen.findByText(HANDED);

    phone.now([{}, DRAFTED]);
    phone.comeBack(8);

    await waitFor(() =>
      expect(stateLine()).toContain("Ligger som utkast i Gmail, inte skickat"),
    );
    expect(stateLine()).toContain("enligt Claude");
    expect(screen.queryByText(HANDED)).toBe(null);
    expect(document.body.textContent).not.toContain("Inget är sparat än");
  });

  it("says that it is not known when the latest can't be read, and Check status brings it", async () => {
    const phone = await openMatter([{}, APPROVED]);
    await openReply(phone.user);
    await phone.user.click(
      await screen.findByRole("button", { name: "Be Claude lägga som utkast" }),
    );

    phone.now(undefined);
    phone.comeBack(60);

    await waitFor(() =>
      expect(stateLine()).toContain("Oklart om utkastet sparades"),
    );
    expect(document.body.textContent).not.toContain("Inget är sparat än");
    expect(screen.queryByText(HANDED)).toBe(null);

    phone.now([{}, DRAFTED]);
    await phone.user.click(
      screen.getByRole("button", { name: "Kontrollera status" }),
    );
    await waitFor(() =>
      expect(stateLine()).toContain("Ligger som utkast i Gmail, inte skickat"),
    );
  });

  it("keeps the text the owner is writing when Claude changed the draft meanwhile", async () => {
    const written = { ...REPLY, version: 2, state: "editing" };
    const phone = await openMatter([{}, written]);
    await openReply(phone.user);
    const field = document.querySelector("textarea")!;
    // One event, no awaits before Claude's change: the debounced autosave has not run yet, so the text is unsaved.
    fireEvent.change(field, { target: { value: `${REPLY.body} Hör av dig!` } });

    phone.now([{}, { ...written, version: 3, body: "Hej Anna, från Claude." }]);
    phone.comeBack(60);

    expect(await screen.findByText("Claude har ändrat utkastet")).toBeVisible();
    expect(document.querySelector("textarea")!.value).toBe(
      `${REPLY.body} Hör av dig!`,
    );
  });

  it("keeps the note the owner is writing, and says that Claude changed the matter under it", async () => {
    const phone = await openMatter([{ note: "Ring Anna." }, APPROVED]);
    await phone.user.click(screen.getByText("Ring Anna."));
    const field = document.querySelector("textarea")!;
    await phone.user.type(field, " Före fredag.");

    phone.now([{ version: 2, note: "Anna har svarat." }, DRAFTED]);
    phone.comeBack(60);

    expect(await screen.findByText("Claude har ändrat ärendet")).toBeVisible();
    expect(document.querySelector("textarea")!.value).toBe(
      "Ring Anna. Före fredag.",
    );
  });

  it("keeps what the owner saved when a read asked before the save arrives after it", async () => {
    const written = { ...REPLY, version: 2, state: "editing" };
    const mine = `${REPLY.body} Hör av dig!`;
    const phone = await openMatter([{}, written]);
    await openReply(phone.user);
    await phone.comeBackAndHold(() => phone.comeBack(60));
    // The held read carries the old text; from here on the server has what the owner is about to save.
    phone.now([{}, { ...written, version: 3, body: mine }]);
    await phone.user.type(document.querySelector("textarea")!, " Hör av dig!");
    // Saved by itself while the read is still out.
    await screen.findByText("Sparat", {}, { timeout: 3000 });

    await phone.releaseReads();

    expect(document.querySelector("textarea")!.value).toBe(mine);
    expect(screen.queryByText("Claude har ändrat utkastet")).toBe(null);
  });

  it("keeps the saved note when a read asked before the save arrives after it", async () => {
    const phone = await openMatter([{ note: "Ring Anna." }, APPROVED]);
    await phone.comeBackAndHold(() => phone.comeBack(60));
    phone.now([{ version: 2, note: "Ring Anna. Före fredag." }, APPROVED]);
    await phone.user.click(screen.getByText("Ring Anna."));
    await phone.user.type(document.querySelector("textarea")!, " Före fredag.");
    await phone.user.click(screen.getByRole("button", { name: "Spara" }));
    await screen.findByText("Ring Anna. Före fredag.");

    await phone.releaseReads();

    expect(screen.getByText("Ring Anna. Före fredag.")).toBeVisible();
    expect(screen.queryByText("Ring Anna.")).toBe(null);
  });

  it("reads once for a quick run of returns, also while something is handed to Claude", async () => {
    const phone = await openMatter([{}, APPROVED]);
    await openReply(phone.user);
    await phone.user.click(
      await screen.findByRole("button", { name: "Be Claude lägga som utkast" }),
    );
    await screen.findByText(HANDED);
    const before = phone.reads();

    phone.comeBack(8);
    await waitFor(() => expect(phone.reads()).toBe(before + 1));
    phone.comeBack(1);
    phone.comeBack(1);
    await act(async () => new Promise((done) => setTimeout(done, 50)));

    expect(phone.reads()).toBe(before + 1);
  });

  it("lets go of what was copied once the matter's card shows the result", async () => {
    const phone = await openMatter([{}, APPROVED]);
    await openReply(phone.user);
    await phone.user.click(
      await screen.findByRole("button", { name: "Be Claude lägga som utkast" }),
    );
    await screen.findByText(HANDED);
    await phone.user.click(
      screen.getByRole("button", { name: /tillbaka till ärendet/i }),
    );
    expect(await screen.findByText(/Kopierat till Claude/)).toBeVisible();

    phone.now([{}, DRAFTED]);
    phone.comeBack(8);

    expect(
      await screen.findByText("Din tur: skicka det från Gmail"),
    ).toBeVisible();
    expect(hasHandover()).toBe(false);
  });
});

const READY = { ...REPLY, version: 2, state: "ready_for_review" };
const OTHER_BODY = "Hej Anna, vi tar det dyrare alternativet.";
const ANOTHER = {
  ...READY,
  id: "019f1000-0000-7000-8000-00000000d002",
  digest: "b".repeat(64),
  body: OTHER_BODY,
};
const EDITED = {
  ...READY,
  version: 3,
  digest: "c".repeat(64),
  body: OTHER_BODY,
};
const approve = () =>
  screen.getByRole("button", { name: /Godkänn (igen )?att lägga/ });
const SEEN = "Jag har sett ändringen";
/**
 * Past the moment in which a button that just changed takes no tap: the guard in use-settled.ts reads performance.now
 * and waits 600 ms, so the clock is moved on by 700 ms rather than waited for. One timer turn lets queued renders run.
 */
const settle = () =>
  act(async () => {
    clockOffset += 700;
    await new Promise((done) => setTimeout(done, 0));
  });

describe("a reply that was changed while the owner was away", () => {
  it.each([
    ["under review, another draft in its place", READY, ANOTHER],
    ["under review, the same draft with another text", READY, EDITED],
    ["approved, another draft in its place", APPROVED, ANOTHER],
    ["approved, the same draft with another text", APPROVED, EDITED],
  ])(
    "%s: says so, and takes no approval before the owner has said they saw it",
    async (_, before, after) => {
      const phone = await openMatter([{}, before]);
      await openReply(phone.user);

      phone.now([{}, after]);
      phone.comeBack(60);

      const seen = await screen.findByRole("button", { name: SEEN });
      const notice = seen.closest(".comm-arrival")!;
      expect(notice.textContent).toContain("Utkastet har ändrats");
      await waitFor(() => expect(notice).toHaveFocus());
      await settle();
      expect(approve()).toHaveAttribute("aria-disabled", "true");
      await phone.user.click(approve());
      expect(phone.sent("decide_communication_draft")).toHaveLength(0);

      await settle();
      await phone.user.click(seen);
      expect(screen.queryByRole("button", { name: SEEN })).toBe(null);
      await phone.user.click(approve());
      const id = (after as { id?: string }).id ?? draftSummary().id;
      await waitFor(() =>
        expect(phone.sent("decide_communication_draft")[0]?.body).toMatchObject(
          { digest: after.digest, draft_id: id },
        ),
      );
    },
    15_000,
  );

  it("takes no word that it was seen from a tap that lands as the text changes", async () => {
    const phone = await openMatter([{}, READY]);
    await openReply(phone.user);
    phone.now([{}, ANOTHER]);
    phone.comeBack(60);

    await phone.user.click(await screen.findByRole("button", { name: SEEN }));
    expect(screen.getByRole("button", { name: SEEN })).toBeVisible();
    await settle();
    await phone.user.click(screen.getByRole("button", { name: SEEN }));
    expect(screen.queryByRole("button", { name: SEEN })).toBe(null);
  });

  const SENT = {
    ...REPLY,
    version: 7,
    state: "sent",
    closed_at: new Date().toISOString(),
    deliveries: [
      {
        ...DRAFTED.deliveries[0]!,
        outcome: "sent",
        evidence: "source_verified",
      },
    ],
  };
  const NOT_SEEN = "Det här är inte svaret du såg";

  it.each([
    ["approved", APPROVED],
    ["under review", READY],
  ])(
    "says nothing of a change when the reply %s was sent as it was",
    async (_, before) => {
      const phone = await openMatter([{}, before]);
      await openReply(phone.user);

      phone.now([{}, SENT]);
      phone.comeBack(60);
      await waitFor(() => expect(stateLine()).toContain("Skickat"));

      expect(screen.queryByText("Utkastet har ändrats")).toBe(null);
      expect(screen.queryByText(NOT_SEEN)).toBe(null);
      expect(screen.queryByRole("button", { name: SEEN })).toBe(null);
    },
  );

  it("says that what was sent is not what was shown", async () => {
    const phone = await openMatter([{}, APPROVED]);
    await openReply(phone.user);

    phone.now([{}, { ...SENT, digest: "d".repeat(64), body: OTHER_BODY }]);
    phone.comeBack(60);

    expect(await screen.findByText(NOT_SEEN)).toBeVisible();
    expect(screen.queryByRole("button", { name: SEEN })).toBe(null);
  });

  it("asks nothing extra when the return finds the reply as it was", async () => {
    const phone = await openMatter([{}, READY]);
    await openReply(phone.user);
    const reads = phone.reads();

    phone.comeBack(60);
    await waitFor(() => expect(phone.reads()).toBe(reads + 1));
    await settle();

    expect(screen.queryByRole("button", { name: SEEN })).toBe(null);
    expect(approve()).not.toHaveAttribute("aria-disabled");
  });

  it("takes no tap on Approve while the matter is read after the return", async () => {
    const phone = await openMatter([{}, READY]);
    await openReply(phone.user);
    await settle();
    await phone.comeBackAndHold(() => phone.comeBack(60));

    expect(stateLine()).toContain("Hämtar det senaste");
    expect(approve()).toHaveAttribute("aria-disabled", "true");
    await phone.user.click(approve());
    expect(phone.sent("decide_communication_draft")).toHaveLength(0);

    await phone.releaseReads();
    await waitFor(() => expect(approve()).not.toHaveAttribute("aria-disabled"));
  });
});

describe("what was being edited when the owner left", () => {
  const save = () => screen.getByRole("button", { name: "Spara" });

  it("is refused at the first Save when someone else changed the note meanwhile", async () => {
    const phone = await openMatter([{ note: "Ring Anna." }, APPROVED]);
    await phone.user.click(screen.getByText("Ring Anna."));
    await phone.user.type(document.querySelector("textarea")!, " Före fredag.");
    phone.now([{ version: 2, note: "Anna har svarat." }, APPROVED]);
    phone.comeBack(60);
    await screen.findByText("Claude har ändrat ärendet");

    await phone.user.click(save());

    await waitFor(() =>
      expect(phone.sent("save_communication_items")).toHaveLength(1),
    );
    expect(phone.sent("save_communication_items")[0]!.body).toMatchObject({
      items: [{ expected_version: 1 }],
    });
    await waitFor(() => expect(save()).toBeEnabled());
    expect(document.querySelector("textarea")!.value).toBe(
      "Ring Anna. Före fredag.",
    );

    await phone.user.click(save());
    await waitFor(() =>
      expect(phone.sent("save_communication_items")[1]?.body).toMatchObject({
        items: [{ expected_version: 2 }],
      }),
    );
  });

  it("is refused again when someone changes it once more after the first refusal", async () => {
    const phone = await openMatter([{ note: "Ring Anna." }, APPROVED]);
    const sent = () => phone.sent("save_communication_items");
    await phone.user.click(screen.getByText("Ring Anna."));
    await phone.user.type(document.querySelector("textarea")!, " Före fredag.");
    phone.now([{ version: 2, note: "Anna har svarat." }, APPROVED]);
    phone.comeBack(60);
    await screen.findByText("Claude har ändrat ärendet");
    await phone.user.click(save());
    await waitFor(() => expect(sent()).toHaveLength(1));
    await waitFor(() => expect(save()).toBeEnabled());

    phone.now([{ version: 3, note: "Anna ringer själv." }, APPROVED]);
    const reads = phone.reads();
    phone.comeBack(60);
    await waitFor(() => expect(phone.reads()).toBe(reads + 1));
    await screen.findByText("Claude har ändrat ärendet");
    await phone.user.click(save());

    await waitFor(() =>
      expect(sent()[1]?.body).toMatchObject({
        items: [{ expected_version: 2 }],
      }),
    );
    await waitFor(() => expect(save()).toBeEnabled());
    await phone.user.click(save());
    await waitFor(() =>
      expect(sent()[2]?.body).toMatchObject({
        items: [{ expected_version: 3 }],
      }),
    );
  });

  const editTitle = async (phone: Awaited<ReturnType<typeof openMatter>>) => {
    await phone.user.click(screen.getByRole("button", { name: MATTER }));
    return screen.getByRole("textbox", { name: "Titel" });
  };

  it("is refused at the first Save when someone else changed the title meanwhile", async () => {
    const phone = await openMatter([{}, APPROVED]);
    await phone.user.type(await editTitle(phone), " nu");
    phone.now([{ version: 2, title: "Offerten är besvarad" }, APPROVED]);
    phone.comeBack(60);
    await screen.findByText("Claude har ändrat ärendet");

    await phone.user.click(save());

    await waitFor(() =>
      expect(phone.sent("save_communication_items")[0]?.body).toMatchObject({
        items: [{ expected_version: 1 }],
      }),
    );
    expect(screen.getByRole("textbox", { name: "Titel" })).toHaveValue(
      `${MATTER} nu`,
    );
  });

  it("saves nothing for a title the owner did not change", async () => {
    const phone = await openMatter([{}, APPROVED]);
    await editTitle(phone);
    phone.now([{ version: 2, title: "Offerten är besvarad" }, APPROVED]);
    phone.comeBack(60);
    await screen.findByText("Claude har ändrat ärendet");

    await phone.user.click(save());

    expect(
      await screen.findByRole("button", { name: "Offerten är besvarad" }),
    ).toBeVisible();
    expect(phone.sent("save_communication_items")).toHaveLength(0);
  });
});

describe("what was copied for Claude about a reply that is gone", () => {
  const copied = async () => {
    const phone = await openMatter([{}, APPROVED]);
    await openReply(phone.user);
    await phone.user.click(
      await screen.findByRole("button", { name: "Be Claude lägga som utkast" }),
    );
    await screen.findByText(HANDED);
    expect(hasHandover()).toBe(true);
    return phone;
  };
  const toMatter = (phone: Awaited<ReturnType<typeof openMatter>>) =>
    phone.user.click(
      screen.getByRole("button", { name: /tillbaka till ärendet/i }),
    );

  it("is let go when the owner throws the draft away", async () => {
    const phone = await copied();
    await phone.user.click(
      screen.getByRole("button", { name: "Fler val för utkastet" }),
    );
    await phone.user.click(
      screen.getByRole("button", { name: "Kasta utkastet" }),
    );
    await phone.user.click(screen.getByRole("button", { name: "Kasta" }));

    await waitFor(() => expect(hasHandover()).toBe(false));
  });

  it("is let go when the draft was thrown away elsewhere", async () => {
    const phone = await copied();
    await toMatter(phone);
    phone.now([
      {},
      { ...APPROVED, state: "cancelled", closed_at: new Date().toISOString() },
    ]);
    phone.comeBack(8);

    await waitFor(() => expect(hasHandover()).toBe(false));
  });
});
