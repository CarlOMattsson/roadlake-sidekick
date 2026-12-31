import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import {
  ApproveGroup,
  groupBatch,
  type ApproveGroupItem,
} from "@/features/mcp-apps/ui/approve-group";

import { stubGroupLayout } from "./card-layout";

const items: ApproveGroupItem[] = [
  { id: "a", label: "Skapa uppgift: Ring Karin" },
  { id: "b", label: "Skapa kontakt: Lena Holm" },
  { id: "c", label: "Koppla anteckning till Flytten" },
  { id: "d", label: "Ändra uppgift: Skicka offert" },
  { id: "e", label: "Skapa uppgift: Boka plattsättare" },
];

function Harness({
  list = items.slice(0, 3),
  max,
  locale = "sv-SE",
  onApproveAll,
  ...rest
}: {
  list?: ApproveGroupItem[];
  max?: number;
  locale?: string;
  onApproveAll: (ids: string[]) => void;
  card?: boolean;
  onReview?: (id: string) => void;
}) {
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  return (
    <ApproveGroup
      locale={locale}
      title="3 säkra förslag"
      items={list}
      excluded={excluded}
      max={max}
      onToggle={(id) =>
        setExcluded((now) => {
          const next = new Set(now);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        })
      }
      onApproveAll={onApproveAll}
      {...rest}
    />
  );
}

describe("groupBatch", () => {
  it("covers every item without a cap, less the rows taken out", () => {
    expect(groupBatch(items, new Set(["b"]))).toEqual({
      batch: items,
      ids: ["a", "c", "d", "e"],
      beyond: 0,
    });
  });

  it("covers at most max items per confirmation, and a row taken out pulls in none", () => {
    const capped = groupBatch(items, new Set(["b"]), 3);
    expect(capped.batch.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(capped.ids).toEqual(["a", "c"]);
    expect(capped.beyond).toBe(2);
    expect(groupBatch(items, new Set(), 0).ids).toEqual([]);
    expect(groupBatch(items.slice(0, 2), new Set(), 3).beyond).toBe(0);
  });
});

describe("ApproveGroup", () => {
  it("counts what is left in the group as rows are taken out and put back", async () => {
    const user = userEvent.setup();
    const approve = vi.fn();
    render(<Harness onApproveAll={approve} />);
    const group = screen.getByRole("region", { name: "3 säkra förslag" });
    const rows = within(group).getAllByRole("button", { pressed: true });
    expect(rows).toHaveLength(3);
    expect(
      within(group).getByRole("button", { name: "Godkänn alla 3" }),
    ).toBeVisible();
    await user.click(rows[1]!);
    expect(rows[1]).toHaveAttribute("aria-pressed", "false");
    await user.click(
      within(group).getByRole("button", { name: "Godkänn 2 valda" }),
    );
    expect(approve).toHaveBeenCalledWith(["a", "c"]);
    rows[0]!.focus();
    await user.keyboard(" ");
    expect(rows[0]).toHaveAttribute("aria-pressed", "false");
    await user.click(rows[1]!);
    expect(
      within(group).getByRole("button", { name: "Godkänn 2 valda" }),
    ).toBeVisible();
  });

  it("holds the button when nothing is left in the group", async () => {
    const user = userEvent.setup();
    const approve = vi.fn();
    render(<Harness list={items.slice(0, 1)} onApproveAll={approve} />);
    await user.click(
      screen.getByRole("button", { name: "Skapa uppgift: Ring Karin" }),
    );
    const button = screen.getByRole("button", { name: "Godkänn" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    await user.click(button);
    expect(approve).not.toHaveBeenCalled();
  });

  it("caps one confirmation at max and names the rest", async () => {
    const user = userEvent.setup();
    const approve = vi.fn();
    render(<Harness list={items} max={3} onApproveAll={approve} />);
    expect(screen.getAllByRole("button", { pressed: true })).toHaveLength(3);
    expect(screen.getByText("Visar 3 av 5, högst 3 åt gången")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Godkänn 3 valda" }));
    expect(approve).toHaveBeenCalledWith(["a", "b", "c"]);
  });

  it("does nothing while it runs, and keeps the group with the failure's line", () => {
    const approve = vi.fn();
    const toggle = vi.fn();
    const props = {
      locale: "sv-SE",
      title: "3 säkra förslag",
      items: items.slice(0, 3),
      excluded: new Set<string>(),
      onToggle: toggle,
      onApproveAll: approve,
    };
    const { rerender } = render(<ApproveGroup {...props} busy />);
    fireEvent.click(screen.getByRole("button", { name: "Godkänner…" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Skapa uppgift: Ring Karin" }),
    );
    expect(approve).not.toHaveBeenCalled();
    expect(toggle).not.toHaveBeenCalled();
    rerender(<ApproveGroup {...props} failed />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Det gick inte att godkänna. Försök igen.",
    );
    expect(screen.getAllByRole("button", { pressed: true })).toHaveLength(3);
  });

  it("reads in English", () => {
    render(
      <Harness locale="en-GB" list={items} max={3} onApproveAll={vi.fn()} />,
    );
    expect(
      screen.getByRole("button", { name: "Approve 3 selected" }),
    ).toBeVisible();
    expect(
      screen.getByText("Showing 3 of 5, at most 3 at a time"),
    ).toBeVisible();
  });
});

describe("a group whose rows say what approving sets", () => {
  beforeEach(stubGroupLayout);
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const due = "Förfaller: fre 27 nov";
  const note = (length: number) => `Anteckning: ${"å".repeat(length)}`;
  const row = (name: string) => screen.getByRole("button", { name });
  const more = (name: RegExp) => screen.queryByRole("button", { name });

  it("shows every row whole and offers them all where the group fits", () => {
    render(
      <Harness
        list={[
          { ...items[0]!, sets: [due] },
          { ...items[1]!, sets: ["Roll: Snickare", note(100)] },
          { ...items[2]!, sets: [] },
        ]}
        card
        onApproveAll={vi.fn()}
      />,
    );
    expect(row("Skapa uppgift: Ring Karin")).toHaveAccessibleDescription(due);
    expect(screen.getByText(note(100))).toBeVisible();
    expect(screen.getAllByRole("button", { pressed: true })).toHaveLength(3);
    expect(more(/^Läs allt/)).toBeNull();
    expect(row("Godkänn alla 3")).toBeVisible();
  });

  it("lets a card grow with larger text before it cuts a row", () => {
    onTestFinished(() => {
      document.documentElement.style.fontSize = "";
    });
    const list = items
      .slice(0, 3)
      .map((item) => ({ ...item, sets: [note(220)] }));
    const draw = () =>
      render(<Harness list={list} card onApproveAll={vi.fn()} />);
    const normal = draw();
    expect(screen.queryAllByRole("button", { pressed: true })).toHaveLength(0);
    normal.unmount();
    document.documentElement.style.fontSize = "24px";
    draw();
    expect(screen.getAllByRole("button", { pressed: true })).toHaveLength(3);
    expect(more(/^Läs allt/)).toBeNull();
  });

  it("cuts a group taller than a phone screen, however large the text", () => {
    onTestFinished(() => {
      document.documentElement.style.fontSize = "";
    });
    document.documentElement.style.fontSize = "24px";
    const list = items
      .slice(0, 3)
      .map((item) => ({ ...item, sets: [note(400)] }));
    render(<Harness list={list} card onApproveAll={vi.fn()} />);
    expect(screen.queryAllByRole("button", { pressed: true })).toHaveLength(0);
    expect(screen.getAllByRole("button", { name: /^Läs allt/ })).toHaveLength(
      3,
    );
  });

  it("keeps a cut row out of the group until it is opened, one at a time in a card", async () => {
    const user = userEvent.setup();
    const approve = vi.fn();
    render(
      <Harness
        list={[
          { ...items[0]!, sets: [due] },
          { ...items[1]!, sets: [note(350)] },
          { ...items[2]!, sets: [note(340)] },
        ]}
        card
        onApproveAll={approve}
      />,
    );
    await user.click(row("Godkänn 1 vald"));
    expect(approve).toHaveBeenLastCalledWith(["a"]);
    // The row and the words under it both open it, and it is then in the group.
    await user.click(row("Skapa kontakt: Lena Holm"));
    const second = row("Skapa kontakt: Lena Holm");
    expect(second).toHaveAttribute("aria-pressed", "true");
    expect(second.closest("li")).toHaveAttribute("data-row", "open");
    await user.click(more(/^Läs allt för att ta med: Koppla/)!);
    expect(second.closest("li")).toHaveAttribute("data-row", "tight");
    expect(more(/^Visa mindre: Koppla/)).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    // What was read stays in the group when it closes, and is a plain toggle then.
    await user.click(row("Godkänn alla 3"));
    expect(approve).toHaveBeenLastCalledWith(["a", "b", "c"]);
    await user.click(second);
    expect(second).toHaveAttribute("aria-pressed", "false");
    expect(row("Godkänn 2 valda")).toBeVisible();
    expect(more(/^Läst · Visa igen: Skapa kontakt/)).toBeVisible();
  });

  it("reads a row again when its text has changed", async () => {
    const user = userEvent.setup();
    const list = (length: number) => [
      { ...items[0]!, sets: [note(length)] },
      { ...items[1]!, sets: [note(300)] },
    ];
    const { rerender } = render(
      <Harness list={list(300)} onApproveAll={vi.fn()} />,
    );
    await user.click(row("Skapa uppgift: Ring Karin"));
    expect(row("Godkänn 1 vald")).toBeVisible();
    rerender(<Harness list={list(301)} onApproveAll={vi.fn()} />);
    expect(row("Godkänn")).toHaveAttribute("aria-disabled", "true");
  });

  it("leads to the item's own view where it is not all known, or too high for the card", async () => {
    const user = userEvent.setup();
    const review = vi.fn();
    const list = [
      { ...items[0]!, sets: null },
      { ...items[1]!, sets: [note(900)] },
      { ...items[2]!, sets: [due] },
    ];
    const { unmount } = render(
      <Harness list={list} card onReview={review} onApproveAll={vi.fn()} />,
    );
    await user.click(more(/^Granska: Skapa uppgift/)!);
    await user.click(row("Skapa kontakt: Lena Holm"));
    expect(review.mock.calls).toEqual([["a"], ["b"]]);
    expect(row("Godkänn 1 vald")).toBeVisible();
    unmount();
    // A page has no height to keep: the long row opens in place there, the unknown one still does not.
    render(<Harness list={list} onReview={review} onApproveAll={vi.fn()} />);
    expect(more(/^Granska: Skapa uppgift/)).toBeVisible();
    await user.click(row("Skapa kontakt: Lena Holm"));
    expect(row("Godkänn 2 valda")).toBeVisible();
  });

  it("opens a long row in place where there is no other view, and leaves an unknown one out", async () => {
    const user = userEvent.setup();
    const toggle = vi.fn();
    render(
      <ApproveGroup
        locale="sv-SE"
        title="2 säkra förslag"
        items={[
          { ...items[0]!, sets: [`Beskrivning: ${"å".repeat(1500)}`] },
          { ...items[1]!, sets: null },
        ]}
        excluded={new Set()}
        onToggle={toggle}
        onApproveAll={vi.fn()}
        card
      />,
    );
    expect(screen.queryByRole("button", { name: /^Granska/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: items[0]!.label }));
    const unknown = screen.getByRole("button", { name: items[1]!.label });
    expect(unknown).toHaveAttribute("aria-disabled", "true");
    await user.click(unknown);
    expect(toggle).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: items[0]!.label }).closest("li")!
        .dataset.row,
    ).toBe("open");
    expect(
      screen.getByRole("button", { name: "Godkänn 1 vald" }),
    ).toBeVisible();
  });
});

it("offers no approval of rows that are not measured", () => {
  const list = [{ ...items[0]!, sets: ["Förfaller: fre 27 nov"] }];
  render(<Harness list={list} onApproveAll={vi.fn()} />);
  expect(screen.getByRole("button", { name: "Godkänn" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
});
