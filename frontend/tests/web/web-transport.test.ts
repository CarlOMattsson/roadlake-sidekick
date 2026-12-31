import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HostToolError } from "@/features/mcp-apps/bridge";
import { ANSWER_TIMEOUT_MS } from "@/web/web-request";
import { WebRoomTransport } from "@/web/web-transport";

type Sent = {
  path: string;
  method?: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
};
type Reply = { status?: number; body?: unknown };

let sent: Sent[];
let replies: (Reply | "lost" | "silent" | Promise<Reply>)[];

const answered = (structured: object, tickets?: object): Reply => ({
  body: {
    api_version: "web.v1",
    tool: "x",
    structured,
    ...(tickets ? { tickets } : {}),
  },
});
const refused = (status: number, code?: string, more = {}): Reply => ({
  status,
  body: code ? { status, code, ...more } : undefined,
});

beforeEach(() => {
  sent = [];
  replies = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    sent.push({
      path,
      method: init.method,
      headers: init.headers as Record<string, string>,
      body: JSON.parse((init.body as string | undefined) ?? "{}") as Record<
        string,
        unknown
      >,
    });
    const reply = (await replies.shift()) ?? answered({});
    if (reply === "lost") throw new TypeError("fetch failed");
    if (reply === "silent")
      return new Promise((_, reject) =>
        init.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        ),
      );
    return new Response(
      reply.body === undefined ? "" : JSON.stringify(reply.body),
      { status: reply.status ?? 200 },
    );
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function transport() {
  const onSignedOut = vi.fn();
  const onContact = vi.fn();
  return {
    web: new WebRoomTransport({ onSignedOut, onContact }),
    onSignedOut,
    onContact,
  };
}
const failure = (call: Promise<unknown>) =>
  call.then(
    () => {
      throw new Error("the call went through");
    },
    (error: unknown) => error as HostToolError,
  );

const DECIDE = {
  item_id: "row-1",
  decision: "approve",
  idempotency_key: "key-1",
};

describe("a tool call from the browser workspace", () => {
  it("goes to the tool's own address with the page's header, and gives the structured content", async () => {
    const { web } = transport();
    replies.push(answered({ run: null }));
    await expect(web.call("get_triage_run", {})).resolves.toEqual({
      run: null,
    });
    expect(sent).toEqual([
      {
        path: "/tools/get_triage_run",
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Sidekick-Web": "1",
        },
        body: {},
      },
    ]);
  });

  it("carries the idempotency key in the header and never in the body", async () => {
    const { web } = transport();
    await web.call("update_task", {
      task_id: "t",
      changes: { due_at: null, title: "New" },
      idempotency_key: "key-7",
    });
    expect(sent[0]?.headers["Idempotency-Key"]).toBe("key-7");
    // An emptied field is named, as on the bridge.
    expect(sent[0]?.body).toEqual({
      task_id: "t",
      changes: { title: "New" },
      clear: ["due_at"],
    });
  });

  it("refuses a tool the server has no address for, without asking it", async () => {
    const { web } = transport();
    expect(web.supportsTool("run_ai_plan")).toBe(false);
    expect((await failure(web.call("run_ai_plan", {}))).code).toBe("not_found");
    expect(sent).toEqual([]);
  });

  it("is on a computer only when the device says so", () => {
    const { web } = transport();
    expect(web.surface()).toBe("other");
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: /fine|hover: hover/.test(query),
    }));
    expect(web.surface()).toBe("desktop");
  });
});

describe("the tickets of the owner's decisions", () => {
  it("are kept from an answer and used once", async () => {
    const { web } = transport();
    replies.push(answered({}, { "decide_triage_item:row-1": "t-1" }));
    await web.call("get_triage_chapter", {});
    expect(web.holdsDecision("decide_triage_item", DECIDE)).toBe(true);
    await web.call("decide_triage_item", DECIDE);
    expect(sent[1]?.body.decision_ticket).toBe("t-1");
    expect(web.holdsDecision("decide_triage_item", DECIDE)).toBe(false);
  });

  it("are fetched first when none is held", async () => {
    const { web } = transport();
    replies.push(answered({}, { "decide_triage_item:row-1": "t-2" }));
    await web.call("decide_triage_item", DECIDE);
    expect(sent.map((one) => one.path)).toEqual([
      "/tools/get_triage_item",
      "/tools/decide_triage_item",
    ]);
    expect(sent[1]?.body.decision_ticket).toBe("t-2");
  });

  it("are renewed once when the refusal names the ticket, with the same key", async () => {
    const { web } = transport();
    const key = "decide_triage_item:row-1";
    replies.push(
      answered({}, { [key]: "old" }),
      refused(403, "forbidden", { reason: "app_only" }),
      answered({}, { [key]: "new" }),
      answered({ ok: true }),
    );
    await web.call("get_triage_chapter", {});
    await web.call("decide_triage_item", DECIDE);
    const decisions = sent.filter((one) => /decide/.test(one.path));
    expect(decisions.map((one) => one.body.decision_ticket)).toEqual([
      "old",
      "new",
    ]);
    expect(
      new Set(decisions.map((one) => one.headers["Idempotency-Key"])),
    ).toEqual(new Set(["key-1"]));
  });

  it("are not renewed for another refusal: it would be refused again", async () => {
    const { web } = transport();
    replies.push(
      answered({}, { "decide_triage_item:row-1": "old" }),
      refused(403, "forbidden"),
    );
    await web.call("get_triage_chapter", {});
    const error = await failure(web.call("decide_triage_item", DECIDE));
    expect(error.code).toBe("forbidden");
    expect(sent).toHaveLength(2);
  });

  it("are not renewed for a group: the owner saw another one", async () => {
    const { web } = transport();
    const group = { group_digest: "d", surface: "desktop" };
    replies.push(refused(403, "forbidden", { reason: "app_only" }));
    const error = await failure(web.call("approve_triage_group", group));
    expect(error.reason).toBe("app_only");
    expect(sent).toHaveLength(1);
  });
});

describe("a call that does not go through", () => {
  it("gives the closed code, reason, version and rows, and no text", async () => {
    const { web } = transport();
    replies.push(
      refused(409, "conflict", {
        reason: "triage_group_changed",
        current_version: 4,
        stopped_rows: [{ item_id: "row-1", why: "decided" }],
        detail: "words from the server",
      }),
    );
    const error = await failure(web.call("undo_triage_decision", {}));
    expect(error).toBeInstanceOf(HostToolError);
    expect(error).toMatchObject({
      code: "conflict",
      reason: "triage_group_changed",
      currentVersion: 4,
      stoppedRows: [{ itemId: "row-1", why: "decided" }],
    });
    expect(JSON.stringify(error)).not.toContain("words");
  });

  it("has a code by its status when the body has none", async () => {
    const { web } = transport();
    replies.push(refused(429));
    expect((await failure(web.call("get_task", {}))).code).toBe("rate_limited");
  });

  it("is a lost connection without an answer, and says when there is contact again", async () => {
    const { web, onContact, onSignedOut } = transport();
    replies.push("lost", refused(502), answered({}));
    for (let n = 0; n < 2; n += 1)
      expect((await failure(web.call("get_task", {}))).name).toBe(
        "WebConnectionError",
      );
    await web.call("get_task", {});
    expect(onContact.mock.calls).toEqual([[false], [true]]);
    expect(onSignedOut).not.toHaveBeenCalled();
  });

  it("gives up waiting", async () => {
    vi.useFakeTimers();
    const { web } = transport();
    replies.push("silent");
    const error = failure(web.call("get_task", {}));
    await vi.advanceTimersByTimeAsync(ANSWER_TIMEOUT_MS);
    expect((await error).name).toBe("WebConnectionError");
  });
});

describe("a session that ends while the page is open", () => {
  it("is told once, and nothing more is sent until the owner is back", async () => {
    const { web, onSignedOut } = transport();
    const key = "undo_triage_decision:d-1";
    replies.push(answered({}, { [key]: "t" }), refused(401, "unauthorized"));
    await web.call("get_triage_chapter", {});
    expect((await failure(web.call("get_task", {}))).code).toBe("unauthorized");
    expect((await failure(web.call("get_task", {}))).code).toBe("unauthorized");
    expect(sent).toHaveLength(2);
    expect(onSignedOut).toHaveBeenCalledTimes(1);
    web.resume();
    // The old session's tickets are worth nothing in the new one.
    expect(
      web.holdsDecision("undo_triage_decision", { decision_id: "d-1" }),
    ).toBe(false);
    await web.call("get_task", {});
    expect(sent).toHaveLength(3);
  });

  it("is not ended by a late answer to the session before it", async () => {
    const { web, onSignedOut } = transport();
    let answer!: (reply: Reply) => void;
    replies.push(new Promise((resolve) => (answer = resolve)));
    const late = failure(web.call("get_task", {}));
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    web.resume();
    answer(refused(401, "unauthorized"));
    await late;
    expect(onSignedOut).not.toHaveBeenCalled();
  });
});
