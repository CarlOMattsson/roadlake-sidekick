import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { hierarchyDetailLabelsSv } from "@/features/work-app/hierarchy/hierarchy-detail-labels";
import {
  workEn,
  workSv,
  type WorkLabels,
} from "@/features/work-app/shared/labels";
import type { WorkTransport } from "@/features/work-app/transport/transport";
import { HostToolError } from "@/features/mcp-apps/bridge";
import { WorkView } from "@/features/work-app/view/work-view";
import {
  domain,
  frameOf,
  project,
  taskOf,
} from "@tests/helpers/hierarchy-view-fixtures";
import { transport } from "@tests/helpers/work-app-fixtures";

/*
 * The ⋯ on a Domain's heading in the Projects tab: the name is edited in place with one update_domain, and the
 * shortcut hands the shell a target for the priorities card with the Domain as the link. A simulated host in jsdom,
 * not a real Claude or Android host.
 */

const record = {
  id: domain.id,
  name: "Ekonomi och skatt",
  description: null,
  status: "active",
  version: 2,
};

function show(
  overrides: Partial<WorkTransport> = {},
  onRoute: ((target: unknown) => void) | null = vi.fn(),
  labels: WorkLabels = workSv,
  shown = domain,
) {
  const host = transport({
    updateDomain: vi.fn().mockResolvedValue({ domain: record }),
    getDomain: vi
      .fn()
      .mockResolvedValue({ domain: { ...record, name: "Pengar", version: 7 } }),
    ...overrides,
  });
  render(
    <WorkView
      transport={host}
      initial={frameOf([shown, project], [taskOf("t1", project)])}
      labels={labels}
      onRoute={onRoute ?? undefined}
    />,
  );
  return host;
}

const more = (labels: WorkLabels = workSv) =>
  screen.queryByRole("button", { name: labels.rowMenuButton(domain.title) });

async function openEditor(user: ReturnType<typeof userEvent.setup>) {
  await user.click(more()!);
  await user.click(screen.getByRole("button", { name: workSv.edit }));
  const field = screen.getByRole("textbox", { name: workSv.nameLabel });
  expect(field).toHaveFocus();
  return field;
}

describe("the ⋯ of a Domain", () => {
  it.each([
    [workSv, "Gör till prioritering"],
    [workEn, "Make it a priority"],
  ])(
    "opens the priorities card with the Domain as the link",
    async (labels, name) => {
      const user = userEvent.setup();
      const onRoute = vi.fn();
      show({}, onRoute, labels);
      await user.click(more(labels)!);
      await user.click(screen.getByRole("button", { name }));
      expect(onRoute).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          room: "start",
          view: "priorities",
          data: {
            priority_prefill: {
              link: { kind: "domain", id: domain.id, label: domain.title },
            },
          },
        }),
      );
      expect(screen.queryByRole("button", { name })).toBeNull();
    },
  );

  it("stores a new name with one update_domain and shows it in the heading", async () => {
    const user = userEvent.setup();
    const host = show();
    const field = await openEditor(user);
    await user.clear(field);
    await user.click(screen.getByRole("button", { name: workSv.save }));
    expect(field).toHaveAccessibleDescription(workSv.nameRequired);
    expect(host.updateDomain).not.toHaveBeenCalled();
    await user.type(field, " Ekonomi och skatt ");
    await user.click(screen.getByRole("button", { name: workSv.save }));
    const heading = await screen.findByRole("heading", {
      name: "Ekonomi och skatt",
    });
    expect(host.updateDomain).toHaveBeenCalledExactlyOnceWith(
      domain.id,
      1,
      { name: "Ekonomi och skatt" },
      expect.any(String),
    );
    await waitFor(() => expect(heading).toHaveFocus());
    expect(
      screen.queryByRole("textbox", { name: workSv.nameLabel }),
    ).toBeNull();
    expect(screen.getByText(workSv.saved)).toBeInTheDocument();
  });

  it("keeps the typed name over a conflict, and saves it against the version that was read", async () => {
    const user = userEvent.setup();
    const updateDomain = vi
      .fn()
      .mockRejectedValueOnce(new HostToolError("conflict"))
      .mockResolvedValue({ domain: record });
    show({ updateDomain });
    const field = await openEditor(user);
    await user.clear(field);
    await user.type(field, record.name);
    await user.click(screen.getByRole("button", { name: workSv.save }));
    await screen.findByText(hierarchyDetailLabelsSv.domainConflict);
    await user.click(screen.getByRole("button", { name: workSv.reload }));
    await screen.findByRole("heading", { name: "Pengar" });
    expect(field).toHaveValue(record.name);
    await user.click(screen.getByRole("button", { name: workSv.save }));
    await screen.findByRole("heading", { name: record.name });
    expect(updateDomain).toHaveBeenLastCalledWith(
      domain.id,
      7,
      { name: record.name },
      expect.any(String),
    );
  });

  it("offers only what the host answers", async () => {
    const user = userEvent.setup();
    show({ supportsTool: (name) => name !== "set_priorities" });
    await user.click(more()!);
    expect(screen.getByRole("button", { name: workSv.edit })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Gör till prioritering" }),
    ).toBeNull();
  });

  it("has no priority to offer for an archived Domain", async () => {
    const user = userEvent.setup();
    show({}, vi.fn(), workSv, { ...domain, status: "archived" });
    await user.click(more()!);
    expect(screen.getByRole("button", { name: workSv.edit })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Gör till prioritering" }),
    ).toBeNull();
  });

  it("is not drawn in a view that cannot lead on", () => {
    show({}, null);
    expect(screen.getByRole("heading", { name: domain.title })).toBeVisible();
    expect(more()).toBeNull();
  });

  it("is not drawn where neither is answered", () => {
    show({
      supportsTool: (name) =>
        name !== "set_priorities" && name !== "update_domain",
    });
    expect(screen.getByRole("heading", { name: domain.title })).toBeVisible();
    expect(more()).toBeNull();
  });
});
