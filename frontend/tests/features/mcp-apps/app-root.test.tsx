import { act } from "@testing-library/react";
import { useId } from "react";
import { afterEach, expect, it } from "vitest";

import { createAppRoot, type AppRoot } from "@/features/mcp-apps/app-root";

// The shipped app renders with Preact, whose `useId` starts counting again from the third render of one root. This runs
// on both (npm run test:mcp-app:preact); only Preact can give two parts the same id.

function Named({ name }: { name: string }) {
  return <p id={useId()}>{name}</p>;
}

let root: AppRoot | undefined;
afterEach(() => act(() => root?.unmount()));

it("gives every part its own id, however often the app is drawn again", () => {
  const node = document.createElement("div");
  root = createAppRoot(node);
  const names = ["one", "two", "three", "four"];
  names.forEach((_, at) =>
    act(() =>
      root!.render(
        <main>
          {names.slice(0, at + 1).map((name) => (
            <Named key={name} name={name} />
          ))}
        </main>,
      ),
    ),
  );
  expect(node.textContent).toBe(names.join(""));
  const ids = [...node.querySelectorAll("p")].map((part) => part.id);
  expect(new Set(ids).size).toBe(names.length);
});

it("draws the last view it was given, at once", () => {
  const node = document.createElement("div");
  root = createAppRoot(node);
  act(() => root!.render(<p>first</p>));
  act(() => root!.render(null));
  expect(node.textContent).toBe("");
  act(() => {
    root!.render(<p>second</p>);
    root!.render(<p>last</p>);
  });
  expect(node.textContent).toBe("last");
});
