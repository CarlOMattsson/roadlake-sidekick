import { act, render, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { WebApp } from "@/web/web-app";

it("signs in with a code pasted after the session ended unnoticed", async () => {
  let revoked = false;
  const codes: unknown[] = [];
  const answer = (status: number) => new Response("{}", { status });
  vi.stubGlobal("fetch", (path: string, init: RequestInit) => {
    if (path !== "/session") return new Promise(() => {});
    if (init.method === "GET")
      return Promise.resolve(answer(revoked ? 401 : 200));
    codes.push(JSON.parse(init.body as string));
    return Promise.resolve(answer(200));
  });
  render(<WebApp />);
  await waitFor(() =>
    expect(document.querySelector(".web-page__wait")).toBeNull(),
  );
  revoked = true;
  window.history.replaceState(null, "", "/#code=BCDFGHJKLMNP");
  act(() => void window.dispatchEvent(new HashChangeEvent("hashchange")));
  await waitFor(() => expect(codes).toEqual([{ code: "BCDFGHJKLMNP" }]));
});
