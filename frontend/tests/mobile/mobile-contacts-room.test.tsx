// The Contacts room in the mobile app: the list, a Contact's page and a new Contact, over the device tool gateway
// (ADR-016). The native plugin and the platform are simulated; this is not a real Android run.
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { MobileApp } from "@/mobile/mobile-app";
import { PairingGate } from "@/mobile/pairing-gate";
import type { NativeRequest } from "@/mobile/sidekick-native";
import { fakeNative, ok, type FakeNative } from "@tests/helpers/fake-native";
import { simulatedPlatform } from "@tests/helpers/mobile-platform";

const AGENDA = { items: [], filters: {}, next_cursor: null };
const ANNA = {
  id: "019f0000-0000-7000-8000-0000000000c1",
  display_name: "Anna Andersson",
  archived: false,
  relationship: null,
  organization: "Lindh & Co",
  role: null,
  tags: [],
};
const RECORD = {
  ...ANNA,
  email: null,
  phone: null,
  slack: null,
  context_note: null,
  address: null,
  aliases: [],
  archived_at: null,
  version: 1,
};
const TOOLS = "/companion/v1/tools/";

function tool(request: NativeRequest): string | undefined {
  return request.path.startsWith(TOOLS)
    ? request.path.slice(TOOLS.length)
    : undefined;
}

/** What the server answers: the tools' own structured content in the gateway's wrapper. */
function server(request: NativeRequest) {
  if (request.path === "/companion/v1/work/agenda") return ok(AGENDA);
  const name = tool(request);
  const wrapped = (structured: unknown) =>
    ok({ api_version: "companion.v1", tool: name, structured });
  if (name === "list_contacts")
    return wrapped({ contacts: [ANNA], next_cursor: null });
  if (name === "get_contact_context")
    return wrapped({
      contact: RECORD,
      projects: { items: [], next_cursor: null },
      tasks: { items: [], next_cursor: null },
    });
  if (name === "create_contact")
    return wrapped({
      contact: {
        ...RECORD,
        id: "019f0000-0000-7000-8000-0000000000c2",
        display_name: (request.body as { display_name: string }).display_name,
      },
    });
  return { status: 404, body: { code: "not_found" } };
}

function app(native: FakeNative) {
  const platform = simulatedPlatform();
  render(
    <PairingGate native={native} platform={platform} locale="sv">
      <MobileApp
        transport={new CompanionRoomTransport(native)}
        platform={platform}
        locale="sv"
        native={native}
      />
    </PairingGate>,
  );
}

async function openContacts(user: ReturnType<typeof userEvent.setup>) {
  const strip = await screen.findByRole("navigation", { name: "Rum" });
  await user.click(within(strip).getByRole("button", { name: "Mer" }));
  await user.click(await screen.findByRole("button", { name: "Kontakter" }));
}

afterEach(() => cleanup());

describe("the Contacts room on the phone", () => {
  it("lists the Contacts and opens one, reading both through the gateway", async () => {
    const user = userEvent.setup();
    const native = fakeNative(server);
    app(native);

    await openContacts(user);
    await user.click(await screen.findByText("Anna Andersson"));

    expect(
      await screen.findByRole("heading", { name: "Anna Andersson" }),
    ).toBeVisible();
    const gateway = native.requests.filter((request) => tool(request));
    expect(gateway.every((request) => request.method === "POST")).toBe(true);
    expect(gateway.map(tool)).toEqual(
      expect.arrayContaining(["list_contacts", "get_contact_context"]),
    );
    // The room has no route of its own: nothing it read is a path about contacts.
    expect(
      native.requests.some((request) => request.path.includes("/contacts")),
    ).toBe(false);
  });

  it("creates a Contact with its key in the header, never in the body", async () => {
    const user = userEvent.setup();
    const native = fakeNative(server);
    app(native);

    await openContacts(user);
    await user.click(await screen.findByRole("button", { name: "Ny kontakt" }));
    await user.type(
      await screen.findByRole("textbox", { name: "Ny kontakt" }),
      "Bo Berg",
    );
    await user.click(screen.getByRole("button", { name: "Lägg till" }));

    const created = native.requests.find(
      (request) => tool(request) === "create_contact",
    );
    expect(created?.body).toMatchObject({ display_name: "Bo Berg" });
    expect(created?.body).not.toHaveProperty("idempotency_key");
    expect(created?.idempotencyKey).toMatch(/.{8,}/);
  });
});
