import { expect, it, vi } from "vitest";
import { rootFromToolResult } from "@/features/work-app/transport/transport";
import { readTab } from "@/features/work-app/fullscreen/parts/tab-data";
import type { WorkTransport } from "@/features/work-app/transport/transport";
import { createWorkTransport } from "@/features/work-app/transport/work-transport";

/* The Agenda reads the open Tasks without a date too (include_undated), so its count and Status's can be told apart. */

it("asks the tool for include_undated only when the read is made undated", async () => {
  const call = vi.fn().mockResolvedValue({ items: [], next_cursor: null });
  const transport = createWorkTransport(call as never);

  await transport.getWorkAgenda({ status: "todo" });
  await transport.getWorkAgenda({}, "page-2", { undated: false });
  await transport.getWorkAgenda({ status: "todo" }, "page-2", {
    undated: true,
  });

  const input = (n: number) =>
    call.mock.calls[n]?.[1] as Record<string, unknown>;
  expect(call).toHaveBeenCalledTimes(3);
  expect(call.mock.calls[0]?.[0]).toBe("get_work_agenda");
  expect("include_undated" in input(0)).toBe(false);
  expect("include_undated" in input(1)).toBe(false);
  expect(input(2)).toMatchObject({
    status: "todo",
    include_undated: true,
    cursor: "page-2",
  });
});

it("reads the Agenda tab's first page undated and marks the frame", async () => {
  const page = { items: [], next_cursor: null };
  const getWorkAgenda = vi.fn().mockResolvedValue(page);
  const transport = { getWorkAgenda } as unknown as WorkTransport;

  const frame = await readTab(transport, "agenda", false);

  expect(frame).toEqual({ kind: "agenda", filters: {}, page, undated: true });
  expect(getWorkAgenda).toHaveBeenCalledWith({}, undefined, { undated: true });
});

it.each([
  ["a boolean", true],
  ["the string True", "True"],
  ["the string true", "true"],
])(
  "marks the agenda Claude opened as undated when the result echoes include_undated as %s",
  (_name, echoed) => {
    const frame = rootFromToolResult({
      items: [],
      next_cursor: "page-2",
      filters: { include_undated: echoed, kind: "task" },
    });
    expect(frame).toEqual({
      kind: "agenda",
      filters: { kind: "task" },
      page: { items: [], next_cursor: "page-2" },
      undated: true,
    });
  },
);

it.each([
  ["a false boolean", false],
  ["the string False", "False"],
  ["nothing", undefined],
])(
  "leaves the agenda Claude opened without undated Tasks when include_undated is %s",
  (_name, echoed) => {
    const frame = rootFromToolResult({
      items: [],
      next_cursor: null,
      filters: echoed === undefined ? {} : { include_undated: echoed },
    });
    expect(frame).toEqual({
      kind: "agenda",
      filters: {},
      page: { items: [], next_cursor: null },
    });
  },
);
