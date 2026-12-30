import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { UnsavedAsk } from "@/features/mcp-apps/unsaved-guard";
import { KeyScope } from "@/features/mcp-apps/ui/key-scope";
import { Menu } from "@/features/mcp-apps/ui/menu";
import { SearchSheet } from "@/features/mcp-apps/ui/search-sheet";
import {
  useShortcuts,
  type ShortcutOptions,
} from "@/features/mcp-apps/ui/shortcuts";
import { useViewPicker } from "@/features/mcp-apps/ui/view-picker";

afterEach(cleanup);

// A key that decides something in a room must not reach it while a layer lies open over the room, whether the focus is
// in the layer, on a row beside it or nowhere.

const none = () => undefined;

function Room({
  onKey,
  options,
  children,
}: {
  onKey: () => void;
  options?: ShortcutOptions;
  children?: ReactNode;
}) {
  useShortcuts({ a: onKey, ArrowDown: onKey }, options);
  return (
    <>
      <button type="button">row</button>
      {children}
    </>
  );
}

function Picker() {
  const picker = useViewPicker({
    label: "chapters",
    options: [
      { value: "one", label: "one" },
      { value: "two", label: "two" },
    ],
    value: "one",
    onChange: none,
    shown: true,
  });
  return (
    <>
      {picker.button}
      {picker.menu}
    </>
  );
}

const hits = {
  query: "x",
  phase: "ready" as const,
  results: [{ id: "hit" }],
  nextCursor: null,
  more: "idle" as const,
  change: none,
  loadMore: none,
  retry: none,
  rerun: none,
};

/** Every shared layer, with the control in it that has the focus when it is used. */
const LAYERS: [string, ReactNode, string][] = [
  [
    "a scope that Escape closes",
    <KeyScope key="scope" onEscape={none}>
      <button type="button">inside</button>
    </KeyScope>,
    "inside",
  ],
  [
    "a search sheet",
    <SearchSheet
      key="sheet"
      title="search"
      words={{
        close: "close",
        hint: "hint",
        loading: "loading",
        noMatches: () => "none",
        more: "more",
      }}
      locale="en"
      search={hits}
      busy={false}
      onClose={none}
      renderHit={() => <button type="button">inside</button>}
    />,
    "inside",
  ],
  [
    "the question about unsaved text",
    <UnsavedAsk
      key="ask"
      labels={{
        unsavedAsk: "ask",
        unsavedDiscard: "discard",
        unsavedKeep: "inside",
      }}
      onDiscard={none}
      onKeep={none}
    />,
    "inside",
  ],
  [
    "an open menu",
    <Menu key="menu" anchor={() => null} onClose={none} label="menu">
      <button type="button">inside</button>
    </Menu>,
    "inside",
  ],
];

describe("a room's keys while a layer is open", () => {
  it.each(LAYERS)("do nothing under %s", (_name, layer, inside) => {
    const onKey = vi.fn();
    const view = render(<Room onKey={onKey}>{layer}</Room>);
    for (const target of [
      screen.getByRole("button", { name: inside }),
      screen.getByRole("button", { name: "row" }),
      document.body,
    ])
      for (const key of ["a", "ArrowDown"]) fireEvent.keyDown(target, { key });
    expect(onKey).not.toHaveBeenCalled();
    // Closed, the room has its keys again.
    view.rerender(<Room onKey={onKey} />);
    fireEvent.keyDown(document.body, { key: "a" });
    expect(onKey).toHaveBeenCalledTimes(1);
  });

  it("do nothing under a view picker, from its first press to its last", () => {
    const onKey = vi.fn();
    render(
      <Room onKey={onKey}>
        <Picker />
      </Room>,
    );
    fireEvent.click(screen.getByRole("button", { name: "one" }));
    fireEvent.keyDown(screen.getByRole("menuitemradio", { name: "one" }), {
      key: "a",
    });
    fireEvent.keyDown(document.body, { key: "a" });
    expect(onKey).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("menuitemradio", { name: "one" }), {
      key: "Escape",
    });
    fireEvent.keyDown(document.body, { key: "a" });
    expect(onKey).toHaveBeenCalledTimes(1);
  });

  it("work beside a layer that lies in a hidden room, and beside a scope that is no layer", () => {
    const onKey = vi.fn();
    render(
      <Room onKey={onKey}>
        <div hidden>{LAYERS[0]![1]}</div>
        <KeyScope onEscape={none} layer={false}>
          <button type="button">choice</button>
        </KeyScope>
      </Room>,
    );
    fireEvent.keyDown(screen.getByRole("button", { name: "choice" }), {
      key: "a",
    });
    expect(onKey).toHaveBeenCalledTimes(1);
  });

  it("leave Escape to the room when the focus has left the layer, so there is a way out", () => {
    const onEscape = vi.fn();
    function Escaping({ children }: { children: ReactNode }) {
      useShortcuts({ Escape: onEscape });
      return <>{children}</>;
    }
    render(<Escaping>{LAYERS[0]![1]}</Escaping>);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it("are not the shell's: its own work beside a layer, but never in a menu", () => {
    const onKey = vi.fn();
    render(
      <Room onKey={onKey} options={{ overLayers: true }}>
        {LAYERS[0]![1]}
        <Menu anchor={() => null} onClose={none} label="menu">
          <button type="button">entry</button>
        </Menu>
      </Room>,
    );
    fireEvent.keyDown(screen.getByRole("button", { name: "row" }), {
      key: "a",
    });
    expect(onKey).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByRole("button", { name: "entry" }), {
      key: "a",
    });
    expect(onKey).toHaveBeenCalledTimes(1);
  });
});
