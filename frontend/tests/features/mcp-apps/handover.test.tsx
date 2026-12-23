import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import {
  beginHandover,
  copiedAt,
  useEndUnlisted,
  useHandover,
} from "@/features/mcp-apps/handover";
import { resetKeptTextsForTest } from "@/features/mcp-apps/kept-text";
import { CopyInstruction } from "@/features/mcp-apps/ui/copy-instruction";
import {
  resetUncertainWritesForTest,
  uncertainWrite,
} from "@/features/mcp-apps/uncertain-writes";
import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { fakeNative } from "@tests/helpers/fake-native";

// A handover to Claude: an instruction the owner copied to paste in Claude. Until a result is known it is said on the
// object, with the two ways on, after a switch of room and after the app was closed and opened again.

const TEXT = "Send my approved reply about the offer.";
const OBJECT = "reply:d-1";

const button = (name: string) => screen.getByRole("button", { name });

/** Lets every settled promise run its callbacks. */
const settle = () => act(() => new Promise((done) => setTimeout(done, 0)));

function show(text = TEXT) {
  return render(
    <CopyInstruction text={text} locale="en-GB" handover={OBJECT} />,
  );
}

describe("handover to Claude", () => {
  it("says a copied instruction was handed over and not answered, until it is cancelled", async () => {
    const owner = userEvent.setup();
    show();
    expect(screen.queryByText("Handover started.")).toBeNull();
    await owner.click(button("Copy the instruction"));
    expect(await screen.findByText("Copied. Paste it in Claude.")).toBeTruthy();
    expect(screen.getByText("Handover started.")).toBeTruthy();
    expect(
      screen.getByText(/^Copied \d\d:\d\d\. No word from Claude yet\.$/),
    ).toBeTruthy();
    expect(await navigator.clipboard.readText()).toBe(TEXT);

    // Continue copies the same instruction again; the handover still stands.
    await navigator.clipboard.writeText("");
    await owner.click(button("Continue in Claude"));
    expect(await navigator.clipboard.readText()).toBe(TEXT);
    expect(uncertainWrite("claude_handover", OBJECT)?.key).toBe(TEXT);

    await owner.click(button("Cancel the handover"));
    expect(
      screen.getByText(
        "Cancelled here. Anything already pasted in Claude is not stopped.",
      ),
    ).toBeTruthy();
    expect(button("Copy the instruction")).toBeTruthy();
    expect(screen.queryByText("Handover started.")).toBeNull();
    expect(uncertainWrite("claude_handover", OBJECT)).toBeUndefined();
  });

  it("lets go of a handover once the object's instruction reads differently", async () => {
    beginHandover(OBJECT, TEXT);
    show("Send my approved reply, version 2.");
    expect(screen.queryByText("Handover started.")).toBeNull();
    await settle();
    expect(uncertainWrite("claude_handover", OBJECT)).toBeUndefined();
  });

  it("is said again after the app was closed and opened on the same phone", async () => {
    const native = fakeNative(() => {
      throw new Error("no request in this test");
    });
    new CompanionRoomTransport(native);
    await settle();
    beginHandover(OBJECT, TEXT);
    await settle();

    // A new page over the same phone: memory is gone, the phone's store is not.
    resetKeptTextsForTest();
    resetUncertainWritesForTest();
    new CompanionRoomTransport(native);
    await settle();
    show();
    expect(screen.getByText("Handover started.")).toBeTruthy();
    expect(button("Continue in Claude")).toBeTruthy();
    expect(button("Cancel the handover")).toBeTruthy();
  });

  it("ends the handovers a fresh read no longer lists, and only those under its prefix", async () => {
    beginHandover("ready:a", "2026-11-23");
    beginHandover("ready:b", "2026-11-23");
    beginHandover(OBJECT, TEXT);
    const { rerender } = renderHook(
      ({ listed }: { listed?: { id: string }[] }) =>
        useEndUnlisted("ready:", listed),
      { initialProps: {} },
    );
    // No read yet: nothing ends.
    expect(uncertainWrite("claude_handover", "ready:a")).toBeDefined();
    rerender({ listed: [{ id: "a" }] });
    await settle();
    expect(uncertainWrite("claude_handover", "ready:a")).toBeDefined();
    expect(uncertainWrite("claude_handover", "ready:b")).toBeUndefined();
    expect(uncertainWrite("claude_handover", OBJECT)).toBeDefined();
  });

  it("is read only for the instruction it was begun for", () => {
    beginHandover("ready:a", "2026-11-22");
    const { result } = renderHook(() => useHandover("ready:a", "2026-11-23"));
    expect(result.current).toBeUndefined();
  });

  it("says when it was copied: the time today, the day and the time before", () => {
    const now = Date.now();
    expect(copiedAt(now, "sv-SE")).toMatch(/^\d\d:\d\d$/);
    expect(copiedAt(now - 3 * 86_400_000, "sv-SE")).toMatch(
      /^\d{1,2} [a-zé]+\.? \d\d:\d\d$/,
    );
  });
});
