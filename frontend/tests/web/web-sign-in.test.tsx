import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SignIn } from "@/web/sign-in";
import { webLabelsFor } from "@/web/web-labels";
import { codeOf, takeCodeFromAddress } from "@/web/web-session";

const sv = webLabelsFor("sv").signIn;
let replies: (Response | "lost")[];
let bodies: unknown[];

const answer = (status: number, body: object = {}, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers });

beforeEach(() => {
  replies = [];
  bodies = [];
  vi.stubGlobal("fetch", (_: string, init: RequestInit) => {
    bodies.push(JSON.parse(init.body as string));
    const reply = replies.shift();
    return reply === "lost" || !reply
      ? Promise.reject(new TypeError("fetch failed"))
      : Promise.resolve(reply);
  });
});
afterEach(() => vi.unstubAllGlobals());

function open(props: Partial<Parameters<typeof SignIn>[0]> = {}) {
  const onSignedIn = vi.fn();
  render(
    <SignIn
      locale="sv"
      onLocale={() => undefined}
      title={sv.title}
      intro={sv.intro}
      onSignedIn={onSignedIn}
      {...props}
    />,
  );
  const field = screen.getByLabelText<HTMLInputElement>(sv.code);
  return { onSignedIn, field, user: userEvent.setup() };
}

describe("signing in to the browser workspace", () => {
  it("sends the code however it was typed, and hands on what the server says of the owner", async () => {
    const { onSignedIn, field, user } = open();
    replies.push(answer(200, { signed_in: true, timezone: "Europe/Oslo" }));
    expect(field).toHaveFocus();
    await user.type(field, "bcdf-ghjk lmnp{Enter}");
    await waitFor(() =>
      expect(onSignedIn).toHaveBeenCalledWith({ timezone: "Europe/Oslo" }),
    );
    expect(bodies).toEqual([{ code: "BCDFGHJKLMNP" }]);
  });

  it.each([
    ["nothing", "", sv.missing],
    ["too few letters", "BCDF", sv.malformed],
    ["a letter no code has", "ABCDFGHJKLMN", sv.malformed],
  ])("says so without asking the server: %s", async (_, typed, message) => {
    const { field, user } = open();
    if (typed) await user.type(field, typed);
    await user.click(screen.getByRole("button", { name: sv.submit }));
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(field.getAttribute("aria-describedby")).toContain(
      screen.getByRole("alert").id,
    );
    expect(field).toHaveFocus();
    expect(bodies).toEqual([]);
  });

  it.each([
    ["a code that does not work", () => answer(401), sv.refused],
    [
      "too many attempts",
      () => answer(429, {}, { "Retry-After": "40" }),
      sv.limited("40 sekunder"),
    ],
    ["another address", () => answer(403), sv.address],
    ["no answer", () => "lost" as const, sv.unreachable],
    ["a server in trouble", () => answer(500), sv.server],
  ])("explains %s, with the code still there", async (_, reply, message) => {
    const { onSignedIn, field, user } = open();
    replies.push(reply());
    await user.type(field, "BCDFGHJKLMNP{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(field).toHaveValue("BCDFGHJKLMNP");
    expect(field).toHaveFocus();
    expect(onSignedIn).not.toHaveBeenCalled();
    // The next letter takes the refusal away.
    await user.type(field, "B");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the command that gives a code", () => {
    open();
    expect(screen.getAllByText(/pair-browser/)).toHaveLength(2);
  });

  it("uses the code of a link at once", async () => {
    replies.push(answer(200, { signed_in: true }));
    const { onSignedIn } = open({ given: "BCDFGHJKLMNP" });
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    await act(async () => Promise.resolve());
    expect(bodies).toHaveLength(1);
  });
});

describe("the code", () => {
  it("is twelve consonants, whatever stands between them", () => {
    expect(codeOf(" bcdf-GHJK lmnp ")).toBe("BCDFGHJKLMNP");
    expect(codeOf("BCDFGHJKLMN1")).toBeUndefined();
    expect(codeOf("BCDFGHJKLMNPQ")).toBeUndefined();
  });

  it("is taken out of the address of a link", () => {
    window.history.replaceState(null, "", "/#code=BCDF-GHJK-LMNP");
    expect(takeCodeFromAddress()).toBe("BCDFGHJKLMNP");
    expect(window.location.hash).toBe("");
    expect(takeCodeFromAddress()).toBeUndefined();
  });
});
