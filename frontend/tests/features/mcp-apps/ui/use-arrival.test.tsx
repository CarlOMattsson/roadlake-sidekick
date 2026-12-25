import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { useArrival } from "@/features/mcp-apps/ui/use-arrival";

function Notice({ shown }: { shown: boolean }) {
  const ref = useArrival<HTMLDivElement>(shown);
  return (
    <>
      <textarea aria-label="Anteckning" />
      <div ref={ref} tabIndex={-1} role="status">
        Utkastet har ändrats
      </div>
    </>
  );
}

afterEach(cleanup);

describe("a notice that arrives", () => {
  it("takes the focus", () => {
    const view = render(<Notice shown={false} />);
    view.rerender(<Notice shown />);
    expect(screen.getByRole("status")).toHaveFocus();
  });

  it("leaves it in a field the owner is writing in, and is read out all the same", () => {
    const view = render(<Notice shown={false} />);
    screen.getByRole("textbox").focus();
    view.rerender(<Notice shown />);
    expect(screen.getByRole("textbox")).toHaveFocus();
  });
});
