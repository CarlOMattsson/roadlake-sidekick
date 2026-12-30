import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  forgetPhotoUploads,
  sendPhoto,
  type SentPhoto,
} from "@/features/journal-app/photo-transport";
import { resetKeptTextsForTest } from "@/features/mcp-apps/kept-text";
import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { MobileApp } from "@/mobile/mobile-app";
import { PairingGate } from "@/mobile/pairing-gate";
import { switchLabelsEn, switchLabelsSv } from "@/mobile/phone-switch-labels";
import { createHealthPhone, type HealthPhone } from "@tests/e2e/health-phone";
import { fakeNative, ok, type FakeNative } from "@tests/helpers/fake-native";
import { simulatedPlatform } from "@tests/helpers/mobile-platform";
import type {
  FailedWrite,
  NativeRequest,
  RecordWriteKind,
} from "@/mobile/sidekick-native";

const PHONE = {
  kind: "companion_device",
  id: "019f0000-0000-7000-8000-000000000201",
  label: "Pixel 8",
  capabilities: ["companion:tasks:read"],
  status: "active",
  created_at: "2026-10-02T08:00:00Z",
  last_used_at: "2026-12-15T09:41:00Z",
  expires_at: "2027-10-02T08:00:00Z",
  revoked_at: null,
  current: true,
};

function answer(request: NativeRequest) {
  if (request.path === "/companion/v1/work/agenda")
    return ok({
      items: [
        {
          kind: "task",
          id: "019f0000-0000-7000-8000-0000000000a1",
          title: "Skicka offert",
          status: "todo",
          due_at: null,
          version: 1,
          agenda_group: "overdue",
        },
      ],
      filters: {},
      next_cursor: null,
    });
  if (request.path.endsWith("/tools/list_connections"))
    return ok({
      api_version: "companion.v1",
      tool: "list_connections",
      structured: { items: [PHONE], truncated: false },
    });
  return { status: 404, body: { code: "not_found" } };
}

function queue(native: FakeNative, kind: RecordWriteKind, title: string) {
  native.records.set(`key-${title}`, {
    generation: 1,
    kind,
    idempotencyKey: `key-${title}`,
    body: { title },
  });
}

const refusedPurchase: FailedWrite = {
  key: "key-brod",
  kind: "purchase",
  reason: "rejected",
  queuedAt: 1,
  itemId: "019f0000-0000-7000-8000-0000000000b1",
  purchased: true,
};

/** Opens the app, its settings and from there the screen about switching phones. */
async function openSwitch(
  native: FakeNative,
  locale: "sv" | "en" = "sv",
  transport = new CompanionRoomTransport(native),
  health?: HealthPhone,
) {
  const user = userEvent.setup();
  const platform = simulatedPlatform();
  const simulated = health && createHealthPhone(health);
  render(
    <MobileApp
      transport={transport}
      platform={platform}
      locale={locale}
      native={native}
      health={simulated && { plugin: simulated.plugin, native: simulated }}
    />,
  );
  await screen.findByText("Skicka offert");
  const [more, settings, row] =
    locale === "sv"
      ? ["Fler val", "Inställningar", "Byta telefon"]
      : ["Fler val", "Settings", "Switch phones"];
  await user.click(screen.getByRole("button", { name: more }));
  await user.click(screen.getByRole("button", { name: settings }));
  await user.click(await screen.findByRole("button", { name: row }));
  await screen.findByRole("heading", { name: row, level: 2 });
  return { user, platform };
}

/** A promise the test settles when it chooses; `settle` resolves once what waited for it has the value. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  const settle = (value: T) => {
    resolve(value);
    return promise.then(() => undefined);
  };
  return { promise, settle };
}

const NOTHING_LEFT = { waiting: {}, failed: {}, lostTaps: 0, damaged: false };

const RECEIPT = "Allt är framme";
const group = (name: string) => screen.findByRole("list", { name });

afterEach(() => {
  cleanup();
  resetKeptTextsForTest();
  document.documentElement.removeAttribute("style");
});

describe("switching phones: what is still on this one", () => {
  it("counts what waits by kind, without a word of what was written, while the server is out of reach", async () => {
    const native = fakeNative(answer);
    native.reach.server = false;
    queue(native, "write_journal_entry", "Hemlig rubrik");
    queue(native, "create_task", "Ring banken");
    native.completions.set("019f0000-0000-7000-8000-0000000000a9", 1);
    await openSwitch(native);

    const waiting = await group("Väntar på att skickas");
    expect(
      within(waiting)
        .getAllByRole("listitem")
        .map((row) => row.textContent),
    ).toEqual(["Nya anteckningar1", "Nya uppgifter1", "Avbockade uppgifter1"]);
    expect(screen.queryByText(/Hemlig rubrik/)).toBeNull();
    expect(screen.getByText("Allt är inte framme än")).toBeVisible();
    expect(await screen.findByText(/^Servern svarade inte\./)).toBeVisible();
    expect(screen.queryByText(RECEIPT)).toBeNull();
  });

  it("gives the receipt once the server has taken everything, and only then", async () => {
    const native = fakeNative(answer);
    native.reach.server = false;
    queue(native, "write_journal_entry", "Promenad");
    const { user } = await openSwitch(native);
    await group("Väntar på att skickas");
    await screen.findByText(/^Servern svarade inte\./);
    expect(screen.queryByText(RECEIPT)).toBeNull();

    native.reach.server = true;
    await user.click(screen.getByRole("button", { name: "Skicka nu" }));

    expect(await screen.findByText(RECEIPT)).toBeVisible();
    expect(screen.getByText(/Servern svarade kl\. \d\d:\d\d\./)).toBeVisible();
    expect(
      screen.queryByRole("list", { name: "Väntar på att skickas" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Skicka nu" })).toBeNull();
  });

  it("does not call an empty queue a receipt when the server did not answer", async () => {
    const native = fakeNative(answer);
    native.reach.server = false;
    await openSwitch(native);

    expect(
      await screen.findByText("Det går inte att bekräfta att allt är framme"),
    ).toBeVisible();
    expect(screen.queryByText(RECEIPT)).toBeNull();
    expect(screen.getByRole("button", { name: "Försök igen" })).toBeVisible();
  });

  it("takes the receipt down while it asks again after a return to the app", async () => {
    const native = fakeNative(answer);
    const platform = simulatedPlatform();
    let resume = () => {};
    platform.onResume = (handler) => {
      resume = handler;
      return () => {};
    };
    const user = userEvent.setup();
    render(
      <MobileApp
        transport={new CompanionRoomTransport(native)}
        platform={platform}
        locale="sv"
        native={native}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Fler val" }));
    await user.click(screen.getByRole("button", { name: "Inställningar" }));
    await user.click(
      await screen.findByRole("button", { name: "Byta telefon" }),
    );
    await screen.findByText(RECEIPT);

    const run = deferred<typeof NOTHING_LEFT & { answered: boolean }>();
    native.sendWaiting.mockReturnValue(run.promise);
    act(() => resume());
    expect(screen.queryByText(RECEIPT)).toBeNull();
    expect(screen.getByText("Kontrollerar att allt är framme")).toBeVisible();

    await act(() => run.settle({ ...NOTHING_LEFT, answered: false }));
    expect(
      await screen.findByText("Det går inte att bekräfta att allt är framme"),
    ).toBeVisible();
    expect(screen.queryByText(RECEIPT)).toBeNull();
  });

  it("gives no receipt on a count from before the run", async () => {
    const native = fakeNative(answer);
    const run = deferred<typeof NOTHING_LEFT & { answered: boolean }>();
    native.sendWaiting.mockReturnValue(run.promise);
    await openSwitch(native);
    await waitFor(() => expect(native.sendWaiting).toHaveBeenCalled());

    // The read after the run fails, and the one after that never answers: nothing but the old count is at hand.
    native.leftOnPhone
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockReturnValue(new Promise<never>(() => {}));
    await act(() => run.settle({ ...NOTHING_LEFT, answered: true }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Det gick inte att läsa vad som väntar på telefonen.",
    );
    expect(screen.queryByText(RECEIPT)).toBeNull();
  });

  it("says that it does not know when the phone's queues cannot be read", async () => {
    const native = fakeNative(answer);
    native.leftOnPhone.mockRejectedValue(new Error("unavailable"));
    const { user } = await openSwitch(native);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Det gick inte att läsa vad som väntar på telefonen.",
    );
    expect(screen.queryByText(RECEIPT)).toBeNull();

    native.leftOnPhone.mockReset();
    native.leftOnPhone.mockResolvedValue({
      waiting: {},
      failed: {},
      lostTaps: 0,
      damaged: false,
    });
    await user.click(screen.getByRole("button", { name: "Försök igen" }));
    expect(await screen.findByText(RECEIPT)).toBeVisible();
  });

  it("holds the receipt back for a refused change, which is resolved right here", async () => {
    const native = fakeNative(answer);
    native.failedWrites.set(refusedPurchase.key, refusedPurchase);
    const transport = new CompanionRoomTransport(native);
    // What the Shopping room listens to, to read the refused purchases again.
    const rooms = vi.fn();
    transport.offline.onQueueChanged(rooms);
    const { user } = await openSwitch(native, "sv", transport);

    expect(await group("Skickades inte")).toHaveTextContent("Köp i Inköp1");
    expect(screen.getByText("Allt är inte framme än")).toBeVisible();
    expect(screen.queryByText(RECEIPT)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Visa" }));
    // The run on opening told the rooms already; the phone says nothing of a removal.
    await screen.findByRole("button", { name: "Låt vara: Köp av en vara" });
    await screen.findByText("Allt är inte framme än");
    rooms.mockClear();
    await user.click(
      screen.getByRole("button", { name: "Låt vara: Köp av en vara" }),
    );

    expect(await screen.findByText(RECEIPT)).toBeVisible();
    expect(rooms).toHaveBeenCalled();
  });

  it("tells the drafts that are never sent apart from what waits", async () => {
    const native = fakeNative(answer);
    native.texts.set(
      "journal-drafts",
      JSON.stringify([
        { date: "2026-12-15", title: "", text: "Hemligt utkast", at: 1 },
      ]),
    );
    native.texts.set(
      "plan-drafts",
      JSON.stringify({ "task-1": { base: "x", rows: [] } }),
    );
    sendPhoto(
      "2026-12-15",
      { key: { signature: "a", key: "photo-key-1" } } as SentPhoto,
      () => new Promise(() => undefined),
    );
    await openSwitch(native);

    const drafts = await group("Finns bara på telefonen");
    expect(
      within(drafts)
        .getAllByRole("listitem")
        .map((row) => row.textContent),
    ).toEqual([
      "Utkast i Dagbok1",
      "Utkast till AI-plan1",
      "Foton som inte skickats1",
    ]);
    expect(screen.queryByText(/Hemligt utkast/)).toBeNull();
    await waitFor(() => expect(native.sendWaiting).toHaveBeenCalled());
    expect(screen.queryByText(RECEIPT)).toBeNull();
    forgetPhotoUploads();
  });

  it("does not confirm while a write is without an answer, but a copied instruction is no such write", async () => {
    const native = fakeNative(answer);
    const open = {
      operation: "write_journal_entry",
      key: "key-1",
      object: "2026-12-15",
      at: 1,
      state: "unknown",
    };
    native.texts.set(
      "uncertain-writes",
      JSON.stringify([
        open,
        { ...open, operation: "claude_handover", object: "draft-1" },
      ]),
    );
    await openSwitch(native);

    expect(await group("Fick inget svar")).toHaveTextContent(
      /^Nya anteckningar1$/,
    );
    await waitFor(() => expect(native.sendWaiting).toHaveBeenCalled());
    expect(screen.queryByText(RECEIPT)).toBeNull();
  });

  it("holds the receipt back for a tick the server never took, until the owner has checked it", async () => {
    const native = fakeNative(answer);
    native.losses.lostTaps = 2;
    const { user } = await openSwitch(native);

    expect(await group("Sparades inte")).toHaveTextContent(
      "Avbockade eller flyttade uppgifter2",
    );
    await user.click(
      await screen.findByRole("button", { name: "Jag har kontrollerat" }),
    );

    expect(native.forgetLostTaps).toHaveBeenCalledWith({ seen: 2 });
    expect(await screen.findByText(RECEIPT)).toBeVisible();
  });

  it("never confirms when something on the phone cannot be read, also while the server is silent", async () => {
    const native = fakeNative(answer);
    native.reach.server = false;
    native.losses.damaged = true;
    await openSwitch(native);

    expect(
      await screen.findByText(
        /^Servern svarade inte\..*Något som sparats på telefonen går inte att läsa\./,
      ),
    ).toBeVisible();
    expect(screen.queryByText(RECEIPT)).toBeNull();
  });

  it("never confirms when a queue once could not be read", async () => {
    const native = fakeNative(answer);
    native.losses.damaged = true;
    await openSwitch(native);

    expect(
      await screen.findByText("Det går inte att bekräfta att allt är framme"),
    ).toBeVisible();
    expect(
      screen.getByText(/Något som sparats på telefonen går inte att läsa\./),
    ).toBeVisible();
    expect(screen.queryByText(RECEIPT)).toBeNull();
  });

  it("reads the same in English", async () => {
    const native = fakeNative(answer);
    native.reach.server = false;
    queue(native, "write_journal_entry", "Walk");
    const { user } = await openSwitch(native, "en");

    expect(await group("Waiting to be sent")).toHaveTextContent(
      "New journal entries1",
    );
    native.reach.server = true;
    await screen.findByText(/^The server didn’t answer\./);
    await user.click(screen.getByRole("button", { name: "Send now" }));
    expect(await screen.findByText("Everything has arrived")).toBeVisible();
  });

  it("has the same texts in both languages", () => {
    const shape = (value: unknown): unknown =>
      typeof value === "object" && value !== null
        ? Object.fromEntries(
            Object.entries(value)
              .map(([key, inner]) => [key, shape(inner)] as const)
              .sort(([a], [b]) => a.localeCompare(b)),
          )
        : typeof value;
    expect(shape(switchLabelsEn)).toEqual(shape(switchLabelsSv));
  });
});

describe("switching phones: the ways in and out", () => {
  it("leads from this phone's own row in Anslutningar, and Back returns there", async () => {
    const user = userEvent.setup();
    const native = fakeNative(answer);
    const enabledRooms = ["work", "journal", "control"];
    native.status.mockResolvedValue({ paired: true, enabledRooms });
    native.deviceStatus.mockResolvedValue({ paired: true, enabledRooms });
    render(
      <MobileApp
        transport={new CompanionRoomTransport(native)}
        platform={simulatedPlatform()}
        locale="sv"
        native={native}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Mer" }));
    await user.click(screen.getByRole("button", { name: "Kontroll" }));
    await user.click(
      await screen.findByRole("button", { name: "Anslutningar" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Byta telefon" }),
    );

    expect(await screen.findByText(RECEIPT)).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Tillbaka till Anslutningar" }),
    );
    expect(screen.getByText("Pixel 8")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Inställningar" })).toBeNull();
  });

  it("closes with system Back to the settings, with the focus on its row", async () => {
    const { platform } = await openSwitch(fakeNative(answer));
    await screen.findByText(RECEIPT);
    expect(platform.pressBack()).toBe(true);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Byta telefon" }),
      ).toHaveFocus(),
    );
  });
});

describe("disconnecting says what is lost", () => {
  async function ask(native: FakeNative) {
    const { user } = await openSwitch(native);
    await user.click(
      screen.getByRole("button", { name: "Koppla från den här telefonen" }),
    );
    return screen.getByRole("button", { name: "Koppla från" });
  }

  it("counts what is not sent, and still lets the owner go on", async () => {
    const native = fakeNative(answer);
    native.reach.server = false;
    queue(native, "write_journal_entry", "Promenad");
    queue(native, "create_task", "Ring banken");
    const yes = await ask(native);
    await waitFor(() =>
      expect(yes).toHaveAccessibleDescription(
        /2 ändringar på telefonen har inte skickats och går förlorade\./,
      ),
    );
    expect(yes).toBeEnabled();
  });

  it("does nothing on the press until what waits has been counted", async () => {
    const native = fakeNative(answer);
    const { user } = await openSwitch(native);
    await screen.findByText(RECEIPT);
    const count = deferred<typeof NOTHING_LEFT>();
    native.leftOnPhone.mockReturnValue(count.promise);
    await user.click(
      screen.getByRole("button", { name: "Koppla från den här telefonen" }),
    );
    const yes = screen.getByRole("button", { name: "Koppla från" });
    expect(yes).toHaveAttribute("aria-disabled", "true");
    expect(yes).toHaveAccessibleDescription(/Räknar vad som väntar/);
    await user.click(yes);
    expect(native.unpair).not.toHaveBeenCalled();

    await act(() => count.settle(NOTHING_LEFT));
    await waitFor(() => expect(yes).not.toHaveAttribute("aria-disabled"));
    native.leftOnPhone.mockResolvedValue(NOTHING_LEFT);
    await user.click(yes);
    await waitFor(() => expect(native.unpair).toHaveBeenCalledOnce());
  });

  it("asks again when more is waiting at the press than the owner saw", async () => {
    const native = fakeNative(answer);
    const { user } = await openSwitch(native);
    await screen.findByText(RECEIPT);
    await user.click(
      screen.getByRole("button", { name: "Koppla från den här telefonen" }),
    );
    const yes = screen.getByRole("button", { name: "Koppla från" });
    await waitFor(() =>
      expect(yes).toHaveAccessibleDescription(/Inget väntar på telefonen\./),
    );

    // Queued without a run that would say so, as a tick from a notification is.
    native.completions.set("019f0000-0000-7000-8000-0000000000a9", 1);
    await user.click(yes);

    await waitFor(() =>
      expect(yes).toHaveAccessibleDescription(
        /1 ändring på telefonen har inte skickats och går förlorad\./,
      ),
    );
    expect(native.unpair).not.toHaveBeenCalled();
    await user.click(yes);
    await waitFor(() => expect(native.unpair).toHaveBeenCalledOnce());
  });

  it("asks again when the count can no longer be taken, and then lets the owner go on", async () => {
    const native = fakeNative(answer);
    const yes = await ask(native);
    await waitFor(() =>
      expect(yes).toHaveAccessibleDescription(/Inget väntar på telefonen\./),
    );
    native.leftOnPhone.mockRejectedValue(new Error("unavailable"));
    const user = userEvent.setup();

    await user.click(yes);
    await waitFor(() =>
      expect(yes).toHaveAccessibleDescription(
        /Det gick inte att räkna vad som väntar/,
      ),
    );
    expect(native.unpair).not.toHaveBeenCalled();
    await user.click(yes);
    await waitFor(() => expect(native.unpair).toHaveBeenCalledOnce());
  });

  it("does not disconnect when the question is closed while it counts", async () => {
    const native = fakeNative(answer);
    const yes = await ask(native);
    await waitFor(() =>
      expect(yes).toHaveAccessibleDescription(/Inget väntar på telefonen\./),
    );
    const count = deferred<typeof NOTHING_LEFT>();
    native.leftOnPhone.mockReturnValue(count.promise);
    const user = userEvent.setup();

    await user.click(yes);
    await user.click(screen.getByRole("button", { name: "Avbryt" }));
    await act(() => count.settle(NOTHING_LEFT));

    expect(native.unpair).not.toHaveBeenCalled();
  });

  it("asks again when another kind waits at the press, also with the same total", async () => {
    const native = fakeNative(answer);
    native.reach.server = false;
    queue(native, "create_task", "Ring banken");
    const yes = await ask(native);
    await waitFor(() =>
      expect(yes).toHaveAccessibleDescription(/1 ändring på telefonen/),
    );
    native.records.clear();
    queue(native, "write_journal_entry", "Promenad");
    const user = userEvent.setup();

    await user.click(yes);
    await act(() => Promise.resolve());
    expect(native.unpair).not.toHaveBeenCalled();
    await user.click(yes);
    await waitFor(() => expect(native.unpair).toHaveBeenCalledOnce());
  });

  it("counts the writes without an answer, which may not have arrived", async () => {
    const native = fakeNative(answer);
    const open = { key: "key-1", at: 1, state: "unknown" };
    native.texts.set(
      "uncertain-writes",
      JSON.stringify([
        { ...open, operation: "write_journal_entry", object: "2026-12-15" },
        { ...open, operation: "decide_communication_draft", object: "item-1" },
      ]),
    );
    const yes = await ask(native);

    await waitFor(() =>
      expect(yes).toHaveAccessibleDescription(
        /2 ändringar fick inget svar och kan gå förlorade\./,
      ),
    );
    expect(yes).not.toHaveAccessibleDescription(/Inget väntar/);
  });

  it("says that nothing waits only when it could be read", async () => {
    const yes = await ask(fakeNative(answer));
    await waitFor(() =>
      expect(yes).toHaveAccessibleDescription(/Inget väntar på telefonen\./),
    );
    cleanup();
    const native = fakeNative(answer);
    native.leftOnPhone.mockRejectedValue(new Error("unavailable"));
    const unsure = await ask(native);
    await waitFor(() =>
      expect(unsure).toHaveAccessibleDescription(
        /Det gick inte att räkna vad som väntar på telefonen\. Det som inte har skickats går förlorat\./,
      ),
    );
  });
});

/**
 * A connection revoked from the server: the run made on opening the screen gets a 401, which erases the queues and ends
 * the pairing. The phone says so (`pairingLost`) before the run answers, and then cannot count any more.
 */
describe("switching phones on a revoked connection", () => {
  async function openGated(native: FakeNative) {
    const user = userEvent.setup();
    render(
      <PairingGate native={native} platform={simulatedPlatform()} locale="sv">
        <MobileApp
          transport={new CompanionRoomTransport(native)}
          platform={simulatedPlatform()}
          locale="sv"
          native={native}
        />
      </PairingGate>,
    );
    await screen.findByText("Skicka offert");
    await user.click(screen.getByRole("button", { name: "Fler val" }));
    await user.click(screen.getByRole("button", { name: "Inställningar" }));
    return user;
  }

  function revoke(native: FakeNative) {
    native.records.clear();
    native.completions.clear();
    native.leftOnPhone.mockRejectedValue(new Error("unavailable"));
    native.losePairing();
  }

  const openRow = async (user: ReturnType<typeof userEvent.setup>) =>
    user.click(await screen.findByRole("button", { name: "Byta telefon" }));

  const paired = () => fakeNative(answer, { paired: true });

  it("says how many changes did not arrive, and never that everything did", async () => {
    const native = paired();
    queue(native, "write_journal_entry", "Promenad");
    queue(native, "create_task", "Ring banken");
    native.sendWaiting.mockImplementation(() => {
      revoke(native);
      return Promise.reject(new Error("unavailable"));
    });
    const user = await openGated(native);
    await openRow(user);

    expect(
      await screen.findByText(/Kopplingen har upphört\./),
    ).toHaveTextContent(
      "2 ändringar på telefonen kom inte fram och finns inte kvar här.",
    );
    expect(screen.queryByText(RECEIPT)).toBeNull();
  });

  it("still says it when the screen was left while the run was under way", async () => {
    const native = paired();
    queue(native, "write_journal_entry", "Promenad");
    const run = deferred<typeof NOTHING_LEFT & { answered: boolean }>();
    native.sendWaiting.mockReturnValue(run.promise);
    const user = await openGated(native);
    await openRow(user);
    await waitFor(() => expect(native.sendWaiting).toHaveBeenCalled());
    await user.click(
      screen.getByRole("button", { name: "Tillbaka till Inställningar" }),
    );

    act(() => revoke(native));

    expect(
      await screen.findByText(/Kopplingen har upphört\./),
    ).toHaveTextContent("1 ändring på telefonen kom inte fram");
  });

  it("claims no loss for what had been sent before the connection ended", async () => {
    const native = paired();
    queue(native, "write_journal_entry", "Promenad");
    const user = await openGated(native);
    await openRow(user);
    await screen.findByText(RECEIPT);
    await user.click(
      screen.getByRole("button", { name: "Tillbaka till Inställningar" }),
    );

    act(() => revoke(native));

    expect(
      await screen.findByText(/Kopplingen har upphört\./),
    ).not.toHaveTextContent("kom inte fram");
  });
});

describe("health on the phone that is left", () => {
  it("holds back the receipt while the server has not confirmed a deletion", async () => {
    const native = fakeNative(answer);
    native.sendWaiting.mockResolvedValue({ ...NOTHING_LEFT, answered: true });
    await openSwitch(native, "sv", undefined, { deleting: ["steps"] });
    expect(
      await screen.findByText("Inte raderat på servern än"),
    ).toBeInTheDocument();
    expect(screen.getByText("Allt är inte framme än")).toBeInTheDocument();
    expect(screen.queryByText(RECEIPT)).toBeNull();
  });
});
