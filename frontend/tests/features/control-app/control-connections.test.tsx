import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";

import { ConnectionsView } from "@/features/control-app/connections-view";
import {
  controlEn,
  controlSv,
  type ControlLabels,
} from "@/features/control-app/labels";
import {
  CONNECTIONS_REFUSED,
  type ConnectionRecord,
  type ConnectionsRead,
  type ControlTransport,
  type RevokeResult,
} from "@/features/control-app/transport";

const now = () => new Date("2026-11-29T10:00:00Z");

/** An error as the app client throws it: only the closed code is read by the view. */
function fail(code: string): Error {
  return Object.assign(new Error(code), { code });
}

const phone: ConnectionRecord = {
  kind: "companion_device",
  id: "019f0000-0000-7000-8000-000000000201",
  label: "Pixel 8",
  capabilities: [
    "companion:tasks:read",
    "companion:tasks:complete",
    "companion:shopping:read",
    "companion:shopping:write",
    "companion:push",
    "companion:license",
  ],
  status: "active",
  created_at: "2026-10-01T08:00:00Z",
  last_used_at: "2026-11-29T09:30:00Z",
  expires_at: "2027-02-01T12:00:00Z",
  revoked_at: null,
  current: false,
};

const token: ConnectionRecord = {
  kind: "personal_token",
  id: "019f0000-0000-7000-8000-000000000202",
  label: "Skrivbordstoken",
  capabilities: ["tasks:read", "license:write"],
  status: "active",
  created_at: "2026-10-05T08:00:00Z",
  last_used_at: null,
  expires_at: null,
  revoked_at: null,
  current: false,
};

const oldHook: ConnectionRecord = {
  kind: "webhook_token",
  id: "019f0000-0000-7000-8000-000000000203",
  label: "Kassa-webhook",
  capabilities: ["webhook:shopping:add"],
  status: "revoked",
  created_at: "2026-09-01T08:00:00Z",
  last_used_at: "2026-09-20T08:00:00Z",
  expires_at: null,
  revoked_at: "2026-10-10T12:00:00Z",
  current: false,
};

const lapsed: ConnectionRecord = {
  kind: "personal_token",
  id: "019f0000-0000-7000-8000-000000000204",
  label: "Gammal token",
  capabilities: ["tasks:read"],
  status: "expired",
  created_at: "2026-08-01T08:00:00Z",
  last_used_at: null,
  expires_at: "2026-09-15T12:00:00Z",
  revoked_at: null,
  current: false,
};

const hook: ConnectionRecord = {
  kind: "webhook_token",
  id: "019f0000-0000-7000-8000-000000000205",
  label: "Kassan",
  capabilities: ["webhook:shopping:add"],
  status: "active",
  created_at: "2026-10-20T08:00:00Z",
  last_used_at: "2026-11-28T08:00:00Z",
  expires_at: null,
  revoked_at: null,
  current: false,
};

const tablet: ConnectionRecord = {
  ...phone,
  id: "019f0000-0000-7000-8000-000000000206",
  label: "Surfplatta",
};

type Revoke = (connection: ConnectionRecord) => Promise<RevokeResult>;
type Read = () => Promise<ConnectionsRead>;

/** What a successful revoke answers: the same record, now revoked a moment ago. */
function revoked(connection: ConnectionRecord): Promise<RevokeResult> {
  return Promise.resolve({
    status: "revoked",
    connection: {
      ...connection,
      status: "revoked",
      revoked_at: "2026-11-29T09:59:50Z",
      current: false,
    },
  });
}

function makeTransport(
  options: {
    revoke?: Mock<Revoke> | null;
    again?: ConnectionsRead;
  } = {},
) {
  const revokeConnection =
    options.revoke === null
      ? undefined
      : (options.revoke ?? vi.fn<Revoke>(revoked));
  const connections = vi.fn<Read>(() =>
    Promise.resolve(
      options.again ?? {
        items: [phone, token, oldHook, lapsed],
        truncated: false,
      },
    ),
  );
  const transport: Pick<ControlTransport, "connections" | "revokeConnection"> =
    {
      connections,
      ...(revokeConnection ? { revokeConnection } : {}),
    };
  return { transport, revokeConnection, connections };
}

function renderView(
  initial: ConnectionsRead,
  transport: Pick<
    ControlTransport,
    "connections" | "revokeConnection" | "confirmsOnPhone"
  >,
  extra: {
    labels?: ControlLabels;
    onModelContext?: (summary: string) => void;
    onOpenFull?: () => void;
    onSwitchPhone?: () => void;
    full?: boolean;
  } = {},
) {
  return render(
    <ConnectionsView
      initial={initial}
      transport={transport}
      labels={extra.labels ?? controlSv}
      now={now}
      full={extra.full ?? true}
      {...(extra.onModelContext
        ? { onModelContext: extra.onModelContext }
        : {})}
      {...(extra.onOpenFull ? { onOpenFull: extra.onOpenFull } : {})}
      onSwitchPhone={extra.onSwitchPhone}
    />,
  );
}

const full4: ConnectionsRead = {
  items: [phone, token, oldHook, lapsed],
  truncated: false,
};

afterEach(() => cleanup());

describe("the connection in use (current)", () => {
  const thisPhone: ConnectionRecord = { ...tablet, current: true };

  it("marks this phone in place of its kind, puts it first, and offers no Återkalla but says how a switch goes", () => {
    const { transport } = makeTransport();
    renderView({ items: [phone, thisPhone], truncated: false }, transport);

    const rows = screen
      .getByRole("list", { name: "Anslutningar" })
      .querySelectorAll("li");
    expect(rows[0]).toHaveTextContent("Surfplatta");
    expect(within(rows[0]!).getByText("Den här telefonen")).toBeVisible();
    expect(
      within(rows[0]!).getByText(
        /Byter du telefon\? Para ihop den nya först\. Se sedan att allt härifrån är framme innan du kopplar från\./,
      ),
    ).toBeVisible();
    // The server never lets a device revoke itself, so the row has no button that would only be refused.
    expect(
      screen.queryByRole("button", { name: "Återkalla Surfplatta" }),
    ).toBeNull();
    expect(within(rows[1]!).getByText("Telefon")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Återkalla Pixel 8" }),
    ).toBeVisible();
  });

  it("offers Byta telefon on this phone's own row only, and only where the host has that screen", async () => {
    const user = userEvent.setup();
    const { transport } = makeTransport();
    const connections = { items: [phone, thisPhone], truncated: false };
    const { unmount } = renderView(connections, transport);
    expect(screen.queryByRole("button", { name: "Byta telefon" })).toBeNull();
    unmount();

    const onSwitchPhone = vi.fn();
    renderView(connections, transport, { onSwitchPhone });
    const rows = screen
      .getByRole("list", { name: "Anslutningar" })
      .querySelectorAll("li");
    expect(
      within(rows[1]!).queryByRole("button", { name: "Byta telefon" }),
    ).toBeNull();
    await user.click(
      within(rows[0]!).getByRole("button", { name: "Byta telefon" }),
    );
    expect(onSwitchPhone).toHaveBeenCalledOnce();
  });

  it("says first in the question that another kind of connection is the one in use", async () => {
    const user = userEvent.setup();
    const { transport, revokeConnection } = makeTransport();
    renderView(
      { items: [{ ...token, current: true }], truncated: false },
      transport,
    );

    expect(screen.getByText("Den här anslutningen")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Återkalla Skrivbordstoken" }),
    );
    const question = screen.getByRole("group", {
      name: /^Återkalla åtkomsten för Skrivbordstoken\? /,
    });
    const lines = [...question.querySelectorAll(".control-confirm-detail")].map(
      (line) => line.textContent,
    );
    expect(lines[0]).toBe(
      "Det här är anslutningen du använder nu. Sidekick slutar svara här direkt.",
    );
    expect(revokeConnection).not.toHaveBeenCalled();
  });

  it("says it in English too", () => {
    const { transport } = makeTransport();
    renderView({ items: [thisPhone], truncated: false }, transport, {
      labels: controlEn,
    });

    expect(screen.getByText("This phone")).toBeVisible();
    expect(
      screen.getByText(
        /Switching phones\? Pair the new one first\. Then see that everything here has arrived before you disconnect\./,
      ),
    ).toBeVisible();
  });
});

describe("the list of connections", () => {
  it("lists the active ones first with kind, last use and end, and counts them", () => {
    const { transport } = makeTransport();
    renderView(full4, transport);

    const list = screen.getByRole("list", { name: "Anslutningar" });
    const rows = list.querySelectorAll("li");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Pixel 8");
    expect(rows[1]).toHaveTextContent("Skrivbordstoken");

    expect(screen.getByText("Telefon")).toBeVisible();
    expect(screen.getByText("· använd för 30 min sedan")).toBeVisible();
    // Until when it holds is a line of its own, so a date is never cut across two lines.
    expect(screen.getByText("Gäller till 1 feb 2027")).toBeVisible();
    expect(screen.getByText("Personlig token")).toBeVisible();
    expect(screen.getByText("· aldrig använd")).toBeVisible();
    expect(screen.getByText("Gäller tills den återkallas")).toBeVisible();
    expect(screen.getByText("2 aktiva · 2 avslutade")).toBeVisible();
    // The connector note ends the view.
    expect(screen.getByText(controlSv.connectorNote)).toBeVisible();
  });

  it("calls a device with a watch's rights a watch, also when it is revoked", async () => {
    const user = userEvent.setup();
    const watch: ConnectionRecord = {
      ...phone,
      label: "Pixel Watch",
      capabilities: ["companion:today:read", "companion:tasks:complete"],
    };
    const { transport } = makeTransport();
    renderView({ items: [watch], truncated: false }, transport);

    expect(screen.getByText("Klocka")).toBeVisible();
    expect(screen.queryByText("Telefon")).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Återkalla Pixel Watch" }),
    );
    expect(screen.getByText(controlSv.revokeWatchDetail)).toBeVisible();
    // A watch keeps no drafts: one line on what waits there, no switching or lost cases.
    expect(
      screen.getByText(
        "Ändringar som fortfarande väntar på Pixel Watch kommer inte fram till servern.",
      ),
    ).toBeVisible();
    expect(screen.queryByText("Byter du telefon?")).toBeNull();
  });

  it("still calls a phone that may also read only today's tasks a phone", () => {
    const both: ConnectionRecord = {
      ...phone,
      capabilities: [...phone.capabilities, "companion:today:read"],
    };
    const { transport } = makeTransport();
    renderView({ items: [both], truncated: false }, transport);
    expect(screen.getByText("Telefon")).toBeVisible();
  });

  it("folds the ended ones away, and shows them quiet and without Återkalla when asked", async () => {
    const user = userEvent.setup();
    const { transport } = makeTransport();
    renderView(full4, transport);

    expect(screen.queryByText("Kassa-webhook")).toBeNull();
    expect(screen.queryByText("Gammal token")).toBeNull();
    const fold = screen.getByRole("button", { name: /^Avslutade\s?\(2\)$/ });
    expect(fold).toHaveAttribute("aria-expanded", "false");

    await user.click(fold);

    expect(fold).toHaveAttribute("aria-expanded", "true");
    const ended = screen.getByRole("list", { name: "Avslutade (2)" });
    const rows = ended.querySelectorAll("li");
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).toHaveClass("control-row--quiet");
      expect(row.querySelector("button")).toBeNull();
    }
    expect(screen.getByText("Webhook")).toBeVisible();
    expect(screen.getByText("· återkallad 10 okt")).toBeVisible();
    expect(screen.getByText("· gick ut 15 sep")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Återkalla Kassa-webhook" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Återkalla Gammal token" }),
    ).toBeNull();
  });

  it("opens and closes a row's permissions in human words", async () => {
    const user = userEvent.setup();
    const { transport } = makeTransport();
    renderView(full4, transport);

    const toggle = screen.getByRole("button", {
      name: "6 behörigheter för Pixel 8",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Uppgifter: läsa, bocka av")).toBeNull();

    await user.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const lines = screen.getByRole("list", {
      name: "6 behörigheter för Pixel 8",
    });
    expect(
      [...lines.querySelectorAll("li")].map((line) => line.textContent),
    ).toEqual([
      "Uppgifter: läsa, bocka av",
      "Inköp: läsa, ändra",
      "Notiser",
      "Licens",
    ]);

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Uppgifter: läsa, bocka av")).toBeNull();
  });

  it("says it in English too", () => {
    const { transport } = makeTransport();
    renderView(full4, transport, { labels: controlEn });

    expect(screen.getByText("2 active · 2 ended")).toBeVisible();
    expect(screen.getByText("Phone")).toBeVisible();
    expect(screen.getByText("Personal token")).toBeVisible();
    expect(screen.getByText("· never used")).toBeVisible();
    expect(screen.getByText("Valid until it is revoked")).toBeVisible();
    expect(screen.getByText("Valid until 1 Feb 2027")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "6 permissions for Pixel 8" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Revoke Pixel 8" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: /^Ended\s?\(2\)$/ }),
    ).toBeVisible();
  });
});

describe("the states of the view", () => {
  it("is one calm sentence with the connector note, no Försök igen and no list, when refused", () => {
    const { transport } = makeTransport();
    renderView(CONNECTIONS_REFUSED, transport);

    expect(
      screen.getByText(
        "Den här anslutningen får inte hantera andra anslutningar, men du kan göra det på serverns kommandorad med sidekick-admin, sidekick-companion och sidekick-webhooks.",
      ),
    ).toBeVisible();
    expect(screen.getByText(controlSv.connectorNote)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Försök igen" })).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says there are none, with a hint, when the list is empty", () => {
    const { transport } = makeTransport();
    renderView({ items: [], truncated: false }, transport);

    expect(screen.getByText(controlSv.connectionsEmpty)).toBeVisible();
    expect(screen.getByText(controlSv.connectionsEmptyHint)).toBeVisible();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByText(/aktiv/)).toBeNull();
  });

  it("says when only ended connections are left", () => {
    const { transport } = makeTransport();
    renderView({ items: [oldHook], truncated: false }, transport);

    expect(screen.getByText(controlSv.noneActive)).toBeVisible();
    expect(screen.getByText("Ingen aktiv · 1 avslutad")).toBeVisible();
    expect(
      screen.getByRole("button", { name: /^Avslutade\s?\(1\)$/ }),
    ).toBeVisible();
  });

  it("says the list is cut short in the full view", () => {
    const { transport } = makeTransport();
    renderView({ items: [phone], truncated: true }, transport);

    expect(screen.getByText(controlSv.connectionsTruncated)).toBeVisible();
  });

  it("offers no Återkalla where the transport has no revokeConnection", () => {
    const { transport } = makeTransport({ revoke: null });
    renderView(full4, transport);

    expect(screen.queryByRole("button", { name: /^Återkalla/ })).toBeNull();
    // The rest of the row still works.
    expect(
      screen.getByRole("button", { name: "6 behörigheter för Pixel 8" }),
    ).toBeVisible();
  });
});

describe("switching phones and a lost phone", () => {
  /** The question's paragraphs, each as its text and the words it leads with in weight. */
  async function askFor(
    items: ConnectionRecord[],
    labels: ControlLabels = controlSv,
  ) {
    const user = userEvent.setup();
    const { transport, revokeConnection } = makeTransport();
    renderView({ items, truncated: false }, transport, { labels });
    await user.click(
      screen.getByRole("button", { name: labels.revokeLabel("Pixel 8") }),
    );
    const question = screen.getByRole("group", {
      name: new RegExp(
        `^${labels.revokeQuestion("Pixel 8").replace("?", "\\?")} `,
      ),
    });
    const lines = [...question.querySelectorAll(".control-confirm-detail")];
    return {
      user,
      question,
      revokeConnection,
      texts: lines.map((line) => line.textContent),
      leads: lines.map((line) => line.querySelector("strong")?.textContent),
    };
  }

  it("tells the two cases apart, each led by its own words, between the loss of access and what stays", async () => {
    const { texts, leads } = await askFor([phone, token]);

    expect(leads).toEqual([
      undefined,
      "Byter du telefon?",
      "Borttappad telefon?",
      undefined,
    ]);
    // Not from a phone: the new phone may still have to be paired.
    expect(texts[1]).toBe(
      "Byter du telefon? Para ihop den nya telefonen först. Vad som väntar på Pixel 8 syns inte härifrån. Öppna Inställningar och Byta telefon där: då står det när allt är framme.",
    );
    expect(texts[2]).toBe(
      "Borttappad telefon? Återkalla nu. Ändringar som bara finns på Pixel 8 kommer inte fram till servern. Utkasten där är krypterade och raderas med sina nycklar nästa gång telefonen når servern.",
    );
    expect(texts[3]).toBe(controlSv.revokeScope);
  });

  it("does not ask to pair the new phone when the question is asked on a paired phone", async () => {
    const { texts } = await askFor([phone, { ...tablet, current: true }]);

    expect(texts[1]).toBe(
      "Byter du telefon? Vad som väntar på Pixel 8 syns inte härifrån. Öppna Inställningar och Byta telefon där: då står det när allt är framme.",
    );
  });

  it("revokes at once on the owner's yes, with no check of the phone first", async () => {
    const { user, question, revokeConnection } = await askFor([phone]);

    await user.click(
      within(question).getByRole("button", { name: "Återkalla" }),
    );
    expect(revokeConnection).toHaveBeenCalledTimes(1);
  });

  it("says the same in English", async () => {
    const { texts, leads } = await askFor([phone, token], controlEn);

    expect(leads.slice(1, 3)).toEqual(["Switching phones?", "Lost the phone?"]);
    expect(texts[1]).toBe(
      "Switching phones? Pair the new phone first. What waits on Pixel 8 can’t be seen from here. Open Settings and Switch phones there: it says when everything has arrived.",
    );
    expect(texts[2]).toBe(
      "Lost the phone? Revoke now. Changes that are only on Pixel 8 won’t reach the server. The drafts there are encrypted and are erased with their keys the next time the phone reaches the server.",
    );
  });
});

describe("Återkalla", () => {
  it("asks first, names the connection and what it costs, takes focus, and calls nothing yet", async () => {
    const user = userEvent.setup();
    const { transport, revokeConnection } = makeTransport();
    renderView(full4, transport);

    await user.click(screen.getByRole("button", { name: "Återkalla Pixel 8" }));

    const question = screen.getByRole("group", {
      name: /^Återkalla åtkomsten för Pixel 8\? /,
    });
    expect(question).toHaveFocus();
    expect(question).toHaveTextContent(
      "Telefonen förlorar åtkomsten till Sidekick direkt. För att ansluta igen måste du para ihop den på nytt. Det går inte att ångra.",
    );
    // Revoking touches access alone; a phone's own queue does not arrive.
    expect(question).toHaveTextContent(
      "Det gäller bara åtkomsten. Det som redan finns på servern och Sidekicks minne ändras inte.",
    );
    expect(question).toHaveTextContent(
      "Ändringar som bara finns på Pixel 8 kommer inte fram till servern.",
    );
    // The row's own line names which Pixel 8 it is, in the question too.
    expect(within(question).getByText(/^Telefon · /)).toBeInTheDocument();
    // Outside the phone app nothing says that a confirmation on the phone follows.
    expect(question).not.toHaveTextContent("Telefonen ber dig bekräfta");
    // The question stands where the row's own Återkalla was: that button gives way, so only one is in view.
    expect(
      screen.queryByRole("button", { name: "Återkalla Pixel 8" }),
    ).toBeNull();
    expect(
      within(question).getByRole("button", { name: "Avbryt" }),
    ).toHaveClass("sk-btn--secondary");
    expect(revokeConnection).not.toHaveBeenCalled();
    // The other rows wait while the question stands open.
    expect(
      screen.getByRole("button", { name: "Återkalla Skrivbordstoken" }),
    ).toBeDisabled();
  });

  it("calls revoke once with the record only after the owner's yes, and marks the row in place", async () => {
    const user = userEvent.setup();
    const onModelContext = vi.fn();
    const { transport, revokeConnection } = makeTransport();
    renderView(full4, transport, { onModelContext });

    await user.click(screen.getByRole("button", { name: "Återkalla Pixel 8" }));
    const question = screen.getByRole("group", {
      name: /^Återkalla åtkomsten för Pixel 8\? /,
    });
    await user.click(
      within(question).getByRole("button", { name: "Återkalla" }),
    );

    await waitFor(() => expect(revokeConnection).toHaveBeenCalledTimes(1));
    expect(revokeConnection).toHaveBeenCalledWith(phone);
    expect(await screen.findByText("· återkallad nyss")).toBeVisible();
    // The row stays among the active ones, quiet, with no Återkalla and no question left.
    const list = screen.getByRole("list", { name: "Anslutningar" });
    const rows = list.querySelectorAll("li");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Pixel 8");
    expect(rows[0]).toHaveClass("control-row--quiet");
    expect(
      screen.queryByRole("button", { name: "Återkalla Pixel 8" }),
    ).toBeNull();
    expect(screen.queryByRole("group")).toBeNull();
    expect(
      screen.getByText("Åtkomsten för Pixel 8 är återkallad"),
    ).toBeVisible();
    expect(onModelContext).toHaveBeenCalledTimes(1);
    expect(onModelContext).toHaveBeenCalledWith(controlSv.modelNote.revoked);
    // The other rows are usable again once the revoke is over.
    expect(
      screen.getByRole("button", { name: "Återkalla Skrivbordstoken" }),
    ).toBeEnabled();
  });

  it("says that the phone asks for its own confirmation next, only where it does", async () => {
    const user = userEvent.setup();
    const { transport } = makeTransport();
    renderView(full4, { ...transport, confirmsOnPhone: true });

    await user.click(screen.getByRole("button", { name: "Återkalla Pixel 8" }));

    expect(
      screen.getByText(
        "Sedan bekräftar du med skärmlåset på den här telefonen.",
      ),
    ).toBeVisible();
  });

  it("scrolls the question into view so a connection low in the list is read whole", async () => {
    const user = userEvent.setup();
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const { transport } = makeTransport();
      renderView(full4, transport);

      await user.click(
        screen.getByRole("button", { name: "Återkalla Skrivbordstoken" }),
      );

      expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    } finally {
      // @ts-expect-error jsdom has no scrollIntoView; the view calls it only when it exists.
      delete Element.prototype.scrollIntoView;
    }
  });

  it("clears the answer to an earlier try when a new question is opened", async () => {
    const user = userEvent.setup();
    const { transport } = makeTransport({
      revoke: vi.fn<Revoke>(() =>
        Promise.reject(fail("confirmation_declined")),
      ),
    });
    renderView(full4, transport);

    await user.click(screen.getByRole("button", { name: "Återkalla Pixel 8" }));
    await user.click(
      within(screen.getByRole("group")).getByRole("button", {
        name: "Återkalla",
      }),
    );
    expect(
      await screen.findByText("Inte bekräftat. Inget har ändrats."),
    ).toBeVisible();

    await user.click(
      screen.getByRole("button", { name: "Återkalla Skrivbordstoken" }),
    );

    expect(screen.queryByText("Inte bekräftat. Inget har ändrats.")).toBeNull();
  });

  it("shows Återkallar… on the answer while the revoke is on its way", async () => {
    const user = userEvent.setup();
    let finish: (value: RevokeResult) => void = () => undefined;
    const { transport } = makeTransport({
      revoke: vi.fn<Revoke>(
        () =>
          new Promise<RevokeResult>((resolve) => {
            finish = resolve;
          }),
      ),
    });
    renderView(full4, transport);

    await user.click(screen.getByRole("button", { name: "Återkalla Pixel 8" }));
    await user.click(
      within(screen.getByRole("group")).getByRole("button", {
        name: "Återkalla",
      }),
    );

    expect(
      await screen.findByRole("button", { name: "Återkallar…" }),
    ).toBeDisabled();
    finish({
      status: "revoked",
      connection: {
        ...phone,
        status: "revoked",
        revoked_at: "2026-11-29T09:59:50Z",
        current: false,
      },
    });
    expect(
      await screen.findByText("Åtkomsten för Pixel 8 är återkallad"),
    ).toBeVisible();
  });

  it("calls nothing on Avbryt and gives the focus back to the row's button", async () => {
    const user = userEvent.setup();
    const { transport, revokeConnection } = makeTransport();
    renderView(full4, transport);

    await user.click(screen.getByRole("button", { name: "Återkalla Pixel 8" }));
    await user.click(screen.getByRole("button", { name: "Avbryt" }));

    expect(revokeConnection).not.toHaveBeenCalled();
    expect(screen.queryByRole("group")).toBeNull();
    // The row's own button is back and has the focus.
    const open = screen.getByRole("button", { name: "Återkalla Pixel 8" });
    await waitFor(() => expect(open).toHaveFocus());
    expect(open).toBeEnabled();
  });

  it("calls nothing on Escape either, and focus goes back", async () => {
    const user = userEvent.setup();
    const { transport, revokeConnection } = makeTransport();
    renderView(full4, transport);

    await user.click(screen.getByRole("button", { name: "Återkalla Pixel 8" }));
    await user.keyboard("{Escape}");

    expect(revokeConnection).not.toHaveBeenCalled();
    expect(screen.queryByRole("group")).toBeNull();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Återkalla Pixel 8" }),
      ).toHaveFocus(),
    );
  });

  it("can be done with the keyboard alone", async () => {
    const user = userEvent.setup();
    const { transport, revokeConnection } = makeTransport();
    renderView({ items: [phone], truncated: false }, transport);

    screen.getByRole("button", { name: "Återkalla Pixel 8" }).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("group")).toHaveFocus();
    await user.tab();
    await user.tab();
    expect(screen.getByRole("button", { name: "Återkalla" })).toHaveFocus();
    await user.keyboard("{Enter}");

    await waitFor(() => expect(revokeConnection).toHaveBeenCalledTimes(1));
  });

  it("says it failed, in the row, and offers a retry that calls revoke again", async () => {
    const user = userEvent.setup();
    const revoke = vi
      .fn<Revoke>()
      .mockRejectedValueOnce(fail("internal_error"))
      .mockImplementation(revoked);
    const { transport } = makeTransport({ revoke });
    renderView(full4, transport);

    await user.click(screen.getByRole("button", { name: "Återkalla Pixel 8" }));
    await user.click(
      within(screen.getByRole("group")).getByRole("button", {
        name: "Återkalla",
      }),
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Det gick inte att återkalla.");
    // The notice sits in the row of the connection, not above the list.
    expect(alert.closest("li")).toHaveTextContent("Pixel 8");
    expect(screen.queryByRole("group")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Försök igen" }));

    await waitFor(() => expect(revoke).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("· återkallad nyss")).toBeVisible();
  });

  it("says no permission, without a retry, on forbidden", async () => {
    const user = userEvent.setup();
    const { transport, revokeConnection } = makeTransport({
      revoke: vi.fn<Revoke>(() => Promise.reject(fail("forbidden"))),
    });
    renderView(full4, transport);

    await user.click(screen.getByRole("button", { name: "Återkalla Pixel 8" }));
    await user.click(
      within(screen.getByRole("group")).getByRole("button", {
        name: "Återkalla",
      }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      controlSv.revokeForbidden,
    );
    expect(screen.queryByRole("button", { name: "Försök igen" })).toBeNull();
    expect(revokeConnection).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["confirmation_declined", controlSv, "Inte bekräftat. Inget har ändrats."],
    [
      "confirmation_unavailable",
      controlSv,
      "Telefonen saknar skärmlås. Lägg in ett för att kunna bekräfta.",
    ],
    ["confirmation_declined", controlEn, "Not confirmed. Nothing was changed."],
  ])(
    "says its own sentence, without a retry, when the confirmation is refused (%s)",
    async (code, labels, sentence) => {
      const user = userEvent.setup();
      const { transport, revokeConnection } = makeTransport({
        revoke: vi.fn<Revoke>(() => Promise.reject(fail(code))),
      });
      renderView(full4, transport, { labels });

      await user.click(
        screen.getByRole("button", {
          name: labels.revokeLabel("Pixel 8"),
        }),
      );
      await user.click(
        within(screen.getByRole("group")).getByRole("button", {
          name: labels.revokeYes,
        }),
      );

      const note = await screen.findByText(sentence);
      // The owner's own "no" is a calm note in the connection's row, not an error; a missing lock keeps the caution tone.
      expect(note).toHaveAttribute(
        "data-refusal",
        code === "confirmation_declined" ? "declined" : "no_lock",
      );
      expect(note.closest("li")).toHaveTextContent("Pixel 8");
      expect(screen.queryByRole("button", { name: labels.retry })).toBeNull();
      expect(revokeConnection).toHaveBeenCalledTimes(1);
    },
  );

  it("says a phone cannot revoke itself, without a retry, on the conflict own_device", async () => {
    const user = userEvent.setup();
    const { transport, revokeConnection } = makeTransport({
      revoke: vi.fn<Revoke>(() =>
        Promise.reject(
          Object.assign(new Error("conflict"), {
            code: "conflict",
            reason: "own_device",
          }),
        ),
      ),
    });
    renderView(full4, transport);

    await user.click(screen.getByRole("button", { name: "Återkalla Pixel 8" }));
    await user.click(
      within(screen.getByRole("group")).getByRole("button", {
        name: "Återkalla",
      }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      controlSv.revokeOwnDevice,
    );
    expect(screen.queryByRole("button", { name: "Försök igen" })).toBeNull();
    expect(revokeConnection).toHaveBeenCalledTimes(1);
  });

  it("says the connection is gone and reads the list again on not_found", async () => {
    const user = userEvent.setup();
    const { transport, connections } = makeTransport({
      revoke: vi.fn<Revoke>(() => Promise.reject(fail("not_found"))),
      again: { items: [token, oldHook, lapsed, tablet], truncated: false },
    });
    renderView(full4, transport);

    await user.click(screen.getByRole("button", { name: "Återkalla Pixel 8" }));
    await user.click(
      within(screen.getByRole("group")).getByRole("button", {
        name: "Återkalla",
      }),
    );

    await waitFor(() => expect(connections).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(controlSv.revokeGone)).toBeVisible();
    // The fresh list replaced the old one: Pixel 8 is gone from it.
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Återkalla Pixel 8" }),
      ).toBeNull(),
    );
    expect(screen.getByText("Surfplatta")).toBeVisible();
  });
});

describe("the inline card", () => {
  it("lists two active rows and points to the rest behind its open link", async () => {
    const user = userEvent.setup();
    const onOpenFull = vi.fn();
    const { transport } = makeTransport();
    renderView(
      { items: [phone, token, hook, tablet, oldHook], truncated: true },
      transport,
      { full: false, onOpenFull },
    );

    const list = screen.getByRole("list", { name: "Anslutningar" });
    expect(list.querySelectorAll("li")).toHaveLength(2);
    expect(screen.queryByText("Surfplatta")).toBeNull();
    // The fold of ended ones, the truncation note and the connector note wait behind the link.
    expect(screen.queryByRole("button", { name: /^Avslutade/ })).toBeNull();
    expect(screen.queryByText(controlSv.connectionsTruncated)).toBeNull();
    expect(screen.queryByText(controlSv.connectorNote)).toBeNull();

    const open = screen.getByRole("button", { name: /^Öppna Anslutningar/ });
    expect(open).toHaveTextContent("Öppna Anslutningar · 2 till");
    await user.click(open);
    expect(onOpenFull).toHaveBeenCalledTimes(1);
  });

  it("lists everything and has no link when the card cannot open", () => {
    const { transport } = makeTransport();
    renderView(
      { items: [phone, token, hook, tablet], truncated: false },
      transport,
      {
        full: false,
      },
    );

    expect(
      screen.getByRole("list", { name: "Anslutningar" }).querySelectorAll("li"),
    ).toHaveLength(4);
    expect(screen.queryByRole("button", { name: /^Öppna/ })).toBeNull();
    expect(screen.getByText(controlSv.connectorNote)).toBeVisible();
  });
});
