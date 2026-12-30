// The Communications room in the mobile app: the queue, a matter, a reply draft and the owner's approval with the
// fingerprint, over the device tool gateway (ADR-016). The native plugin and the platform are simulated; this is not a
// real Android run.
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { MobileApp } from "@/mobile/mobile-app";
import type { NativeRequest } from "@/mobile/sidekick-native";
import { fakeNative, ok, type FakeNative } from "@tests/helpers/fake-native";
import { letterInView } from "@tests/helpers/in-view";
import { simulatedPlatform } from "@tests/helpers/mobile-platform";
import {
  draftSummary,
  ids,
  itemRead,
  queue,
} from "../e2e/communications-fixtures";

const AGENDA = { items: [], filters: {}, next_cursor: null };
const TOOLS = "/companion/v1/tools/";
/** A reply that is ready to approve: a destination, a recipient, a subject and the message it answers. */
const READY_DRAFT = {
  state: "ready_for_review",
  destination: {
    label: "Anna, e-post",
    provider: "gmail",
    account_label: "Privat",
  },
  recipients: ["Anna Andersson <anna.andersson@foreningen.example>"],
  subject: "Offerten för hösten",
  reply_target: {
    provider: "google_gmail",
    kind: "mail",
    account_ref: "bo@foreningen.example",
    external_id: "18c9f2ab77d0e431",
    instance_ref: null,
    url: "https://mail.google.com/mail/u/0/#inbox/abc",
    is_matter_thread: true,
  },
};
const MATTER = "Svara om offerten till föreningen";
const TICKET = "v1.1893456000.nonce-one.mac-one";

function tool(request: NativeRequest): string | undefined {
  return request.path.startsWith(TOOLS)
    ? request.path.slice(TOOLS.length)
    : undefined;
}

/** What the server answers: the tools' own structured content in the gateway's wrapper, with the approve ticket. */
function server(request: NativeRequest) {
  if (request.path === "/companion/v1/work/agenda") return ok(AGENDA);
  const name = tool(request);
  const wrapped = (structured: unknown, tickets?: Record<string, string>) =>
    ok({
      api_version: "companion.v1",
      tool: name,
      structured,
      ...(tickets ? { tickets } : {}),
    });
  if (name === "get_communications") return wrapped(queue);
  if (name === "get_communication_item")
    return wrapped(itemRead({}, READY_DRAFT), {
      [`decide_communication_draft.approve:${ids.draftA}`]: TICKET,
    });
  if (name === "decide_communication_draft")
    return wrapped({ draft: draftSummary({ state: "approved" }) });
  return { status: 404, body: { code: "not_found" } };
}

function app(native: FakeNative, rooms: string[]) {
  native.status.mockResolvedValue({
    paired: true,
    serverHost: "sidekick.example",
    enabledRooms: rooms,
  });
  native.deviceStatus.mockResolvedValue({ paired: true, enabledRooms: rooms });
  render(
    <MobileApp
      transport={new CompanionRoomTransport(native)}
      platform={simulatedPlatform()}
      locale="sv"
      native={native}
    />,
  );
}

async function openCommunications(user: ReturnType<typeof userEvent.setup>) {
  const strip = await screen.findByRole("navigation", { name: "Rum" });
  await user.click(within(strip).getByRole("button", { name: "Mer" }));
  await user.click(
    await screen.findByRole("button", { name: "Kommunikation" }),
  );
}

/** The matter shows the reply as a card; opening it is where the owner approves. */
async function openMatterAndDraft(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByText(MATTER));
  const card = await screen.findByText(/Svarsutkast/);
  await user.click(card.closest("button") ?? card);
  // The room ignores a press on text that has only just come, so that nothing is approved on a glance.
  await screen.findByRole("button", { name: /^Godkänn att skicka$/ });
  await new Promise((done) => setTimeout(done, 800));
}

beforeEach(letterInView);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the Communications room on the phone", () => {
  it("stands under Mer when the server names Communications", async () => {
    app(fakeNative(server), ["work", "journal", "communications"]);

    const strip = await screen.findByRole("navigation", { name: "Rum" });
    await userEvent
      .setup()
      .click(within(strip).getByRole("button", { name: "Mer" }));
    expect(
      await screen.findByRole("button", { name: "Kommunikation" }),
    ).toBeVisible();
  });

  it("leaves it out when the server does not name it", async () => {
    app(fakeNative(server), ["work", "journal"]);

    const strip = await screen.findByRole("navigation", { name: "Rum" });
    expect(
      Array.from(strip.querySelectorAll("button")).map((b) => b.textContent),
    ).toEqual(["Arbete", "Dagbok"]);
    expect(screen.queryByText("Kommunikation")).toBeNull();
  });

  it("lists the matters through the gateway and nothing over a communications path", async () => {
    const user = userEvent.setup();
    const native = fakeNative(server);
    app(native, ["work", "journal", "communications"]);

    await openCommunications(user);

    expect(await screen.findByText(MATTER)).toBeVisible();
    const gateway = native.requests.filter((request) => tool(request));
    expect(gateway.map(tool)).toContain("get_communications");
    expect(
      gateway.every((request) => request.idempotencyKey === undefined),
    ).toBe(true);
    expect(
      native.requests.some((request) =>
        request.path.startsWith("/companion/v1/communications"),
      ),
    ).toBe(false);
  });

  it("approves a reply only after the fingerprint, with the ticket the read of the matter handed out", async () => {
    const user = userEvent.setup();
    const native = fakeNative(server);
    app(native, ["work", "journal", "communications"]);

    await openCommunications(user);
    await openMatterAndDraft(user);
    await user.click(
      await screen.findByRole("button", { name: /^Godkänn att skicka$/ }),
    );

    await waitFor(() =>
      expect(
        native.requests.some(
          (request) => tool(request) === "decide_communication_draft",
        ),
      ).toBe(true),
    );
    expect(native.confirmDecision).toHaveBeenCalledExactlyOnceWith({
      reason: "send",
    });
    const decide = native.requests.find(
      (request) => tool(request) === "decide_communication_draft",
    );
    expect(decide?.body).toMatchObject({
      draft_id: ids.draftA,
      decision: "approve",
      decision_ticket: TICKET,
    });
    // Nothing is delivered from the phone.
    expect(
      native.requests.some((request) =>
        (tool(request) ?? "").includes("delivery"),
      ),
    ).toBe(false);
  });

  it("sends nothing and says so when the fingerprint is refused", async () => {
    const user = userEvent.setup();
    const native = fakeNative(server);
    native.confirmDecision.mockResolvedValue({
      confirmed: false,
      reason: "canceled",
    });
    app(native, ["work", "journal", "communications"]);

    await openCommunications(user);
    await openMatterAndDraft(user);
    await user.click(
      await screen.findByRole("button", { name: /^Godkänn att skicka$/ }),
    );

    expect(
      await screen.findByText("Inte bekräftat. Inget har ändrats."),
    ).toBeVisible();
    expect(
      native.requests.some(
        (request) => tool(request) === "decide_communication_draft",
      ),
    ).toBe(false);
  });
});
