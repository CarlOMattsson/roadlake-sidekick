import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { UnsavedGuardContext } from "@/features/mcp-apps/unsaved-guard";
import { CreateField } from "@/features/mcp-apps/ui/create-field";
import { CreateParentTask } from "@/features/work-app/hierarchy/parent-task-create";
import { workEn } from "@/features/work-app/shared/labels";
import type { WorkTransport } from "@/features/work-app/transport/transport";

afterEach(cleanup);

/** Draws `form` where a layer would: `held` says whether leaving it would be asked about. */
function guarded(form: ReactNode) {
  const tokens = new Set<string>();
  const set = (_layer: string, token: string, dirty: boolean) =>
    void (dirty ? tokens.add(token) : tokens.delete(token));
  render(
    <UnsavedGuardContext.Provider value={{ layer: "task", set }}>
      {form}
    </UnsavedGuardContext.Provider>,
  );
  return { held: () => tokens.size > 0 };
}
const type = (field: HTMLElement, value: string) =>
  fireEvent.change(field, { target: { value } });

it("holds text typed in a create field until it is gone", () => {
  const { held } = guarded(
    <CreateField
      label="Step"
      placeholder=""
      initialText="From a search"
      closeLabel="Close"
      addLabel="Add"
      onCreate={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  // The text the field opened with was not typed here.
  expect(held()).toBe(false);
  type(screen.getByRole("textbox"), "Call the painter");
  expect(held()).toBe(true);
  type(screen.getByRole("textbox"), "  ");
  expect(held()).toBe(false);
});

it("holds a new Task's title or date in a Project until it is cancelled", () => {
  const { held } = guarded(
    <CreateParentTask
      parent={{ project_id: "project" }}
      transport={{} as WorkTransport}
      labels={workEn}
      onCreated={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: workEn.newTask }));
  expect(held()).toBe(false);
  type(screen.getByLabelText(workEn.newTaskDue), "2026-11-05");
  expect(held()).toBe(true);
  type(screen.getByLabelText(workEn.newTaskDue), "");
  type(screen.getByLabelText(workEn.newTaskTitle), "Buy paint");
  expect(held()).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: workEn.cancel }));
  expect(held()).toBe(false);
});
