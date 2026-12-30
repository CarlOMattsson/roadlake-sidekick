import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { declareEnabledRooms } from "@/features/mcp-apps/enabled-rooms";
import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { MobileApp } from "@/mobile/mobile-app";
import type { MobilePlatform } from "@/mobile/platform";
import { shareLabelsEn, shareLabelsSv } from "@/mobile/share-labels";
import { SharePictures } from "@/mobile/share-pictures";
import type { SharedPictures } from "@/mobile/sidekick-native";
import { useIncomingShare } from "@/mobile/use-incoming-share";
import {
  fakeNative,
  nativeError,
  ok,
  writesOf,
  type FakeNative,
} from "@tests/helpers/fake-native";

// The canvas the real shrink draws on is not there in a test: each picture becomes a stand-in, and one can be unreadable.
vi.mock("@/features/journal-app/photo-shrink", async (original) => ({
  ...(await original<typeof import("@/features/journal-app/photo-shrink")>()),
  shrinkPhoto: vi.fn(async (file: Blob) => {
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.readAsText(file);
    });
    if (text === "broken") throw new Error("unreadable");
    return {
      photo: btoa(`shrunk ${text}`),
      thumbnail: btoa("thumb"),
      width: 4,
      height: 3,
      mediaType: "image/jpeg" as const,
    };
  }),
}));

afterEach(() => {
  cleanup();
  declareEnabledRooms(undefined);
});

const TWO: SharedPictures = { id: 1, count: 2, left: 0 };

function platform(): MobilePlatform & { pressBack: () => boolean } {
  let back: (() => boolean) | undefined;
  return {
    pressBack: () => back?.() ?? false,
    onBack: (handler) => {
      back = handler;
      return () => {
        if (back === handler) back = undefined;
      };
    },
    launchSearch: () => "",
    onLaunchSearch: () => () => undefined,
    onResume: () => () => undefined,
    safeAreaInsets: () => undefined,
  };
}

function sheet(
  native: FakeNative,
  pictures: SharedPictures = TWO,
  locale: "sv" | "en" = "sv",
  onClose: () => void = () => undefined,
) {
  return render(
    <SharePictures
      transport={new CompanionRoomTransport(native)}
      native={native}
      pictures={pictures}
      locale={locale}
      onClose={onClose}
    />,
  );
}

const added = () => ok({ photo: { id: "p", version: 1 } });

describe("pictures shared into the app", () => {
  it("previews them and sends nothing before the button is pressed", async () => {
    const native = fakeNative(() => ok({}));
    native.uploadJournalPhoto.mockImplementation(() =>
      Promise.resolve(added()),
    );
    const user = userEvent.setup();
    const close = vi.fn();
    sheet(native, TWO, "sv", close);

    expect(
      await screen.findByRole("img", { name: "Foto 2" }),
    ).toBeInTheDocument();
    expect(screen.getByText("2 foton till dagens dagbok.")).toBeVisible();
    expect(native.uploadJournalPhoto).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: shareLabelsSv.picturesAdd }),
    );

    expect(
      await screen.findByText("2 foton tillagda i dagens dagbok."),
    ).toBeVisible();
    const sent = native.uploadJournalPhoto.mock.calls.map(([call]) => call);
    expect(sent.map((call) => atob(call.photo))).toEqual([
      "shrunk picture 0",
      "shrunk picture 1",
    ]);
    expect(sent[0]!.journalDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(sent[0]!.idempotencyKey).not.toBe(sent[1]!.idempotencyKey);
    expect(writesOf(native.requests)).toEqual([]);
    await user.click(screen.getByRole("button", { name: shareLabelsSv.done }));
    expect(close).toHaveBeenCalled();
  });

  it("sends only what is left again, with the same key, after a failure", async () => {
    const native = fakeNative(() => ok({}));
    native.uploadJournalPhoto
      .mockImplementationOnce(() => Promise.resolve(added()))
      .mockImplementationOnce(() => Promise.reject(nativeError("offline")))
      .mockImplementation(() => Promise.resolve(added()));
    const user = userEvent.setup();
    sheet(native, TWO, "en");

    await screen.findByRole("img", { name: "Photo 2" });
    await user.click(
      screen.getByRole("button", { name: shareLabelsEn.picturesAdd }),
    );
    expect(
      await screen.findByText(shareLabelsEn.picturesFailed(1, 2), {
        exact: false,
      }),
    ).toBeVisible();
    // Leaving now keeps the one that is there, so it is not called a cancel.
    expect(
      screen.getByRole("button", { name: shareLabelsEn.close }),
    ).toBeEnabled();

    await user.click(screen.getByRole("button", { name: shareLabelsEn.retry }));

    expect(
      await screen.findByText("2 photos added to today’s journal."),
    ).toBeVisible();
    const keys = native.uploadJournalPhoto.mock.calls.map(
      ([call]) => call.idempotencyKey,
    );
    expect(keys).toHaveLength(3);
    expect(keys[2]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("leaves out what cannot be read and says how many, also beyond ten", async () => {
    const native = fakeNative(() => ok({}));
    native.readSharedPicture.mockImplementation(({ index }) =>
      index === 0
        ? Promise.reject(nativeError("bad_request"))
        : Promise.resolve({ data: btoa(index === 1 ? "broken" : "fine") }),
    );
    sheet(native, { id: 3, count: 3, left: 2 });

    expect(
      await screen.findByRole("img", { name: "Foto 1" }),
    ).toBeInTheDocument();
    expect(screen.getByText(shareLabelsSv.picturesUnreadable(2))).toBeVisible();
    expect(screen.getByText(shareLabelsSv.picturesLeft(2))).toBeVisible();
    expect(screen.getAllByRole("img")).toHaveLength(1);
  });

  it("only offers to close when the journal is off", () => {
    declareEnabledRooms(["work"]);
    const native = fakeNative(() => ok({}));
    sheet(native);

    expect(screen.getByText(shareLabelsSv.picturesUnavailable)).toBeVisible();
    expect(
      screen.getByRole("button", { name: shareLabelsSv.close }),
    ).toBeVisible();
    expect(native.readSharedPicture).not.toHaveBeenCalled();
  });

  /** The app as main.tsx wires it: the shares are held above the app and handed to it. */
  function mountApp(native: FakeNative, host: MobilePlatform = platform()) {
    function App() {
      const incoming = useIncomingShare(native);
      return (
        <MobileApp
          transport={new CompanionRoomTransport(native)}
          platform={host}
          locale="sv"
          native={native}
          share={incoming.share}
          onShareClosed={incoming.clear}
          onShareHeld={incoming.hold}
        />
      );
    }
    return render(<App />);
  }

  const emptyApp = () => fakeNative(() => ok({ items: [], filters: {} }));

  /** An upload that waits until the test lets it through. */
  function heldUploads(native: FakeNative) {
    const waiting: (() => void)[] = [];
    native.uploadJournalPhoto.mockImplementation(
      () => new Promise((resolve) => waiting.push(() => resolve(added()))),
    );
    return async () => {
      await waitFor(() => expect(waiting.length).toBeGreaterThan(0));
      await act(async () => {
        waiting.shift()!();
        await new Promise((done) => setTimeout(done, 0));
      });
    };
  }

  it("opens over the running app when pictures arrive", async () => {
    const native = emptyApp();
    mountApp(native);
    await waitFor(() => expect(native.takeShare).toHaveBeenCalled());

    act(() => native.receivePictures(TWO));

    expect(
      await screen.findByText("2 foton till dagens dagbok."),
    ).toBeVisible();
  });

  it("keeps the sheet through Back and another share while it adds, and shows that one after", async () => {
    const user = userEvent.setup();
    const native = emptyApp();
    const letOneThrough = heldUploads(native);
    const host = platform();
    mountApp(native, host);
    await waitFor(() => expect(native.takeShare).toHaveBeenCalled());
    act(() => native.receivePictures(TWO));
    await screen.findByRole("img", { name: "Foto 2" });
    await user.click(
      screen.getByRole("button", { name: shareLabelsSv.picturesAdd }),
    );

    let consumed = false;
    act(() => {
      consumed = host.pressBack();
    });
    await act(async () => {
      native.receivePictures({ id: 2, count: 1, left: 0 });
      await new Promise((done) => setTimeout(done, 0));
    });

    expect(consumed).toBe(true);
    expect(screen.getByText("2 foton till dagens dagbok.")).toBeVisible();
    await letOneThrough();
    await letOneThrough();
    expect(
      await screen.findByText("2 foton tillagda i dagens dagbok."),
    ).toBeVisible();
    expect(native.uploadJournalPhoto).toHaveBeenCalledTimes(2);

    await user.click(screen.getByRole("button", { name: shareLabelsSv.done }));

    expect(await screen.findByText("1 foto till dagens dagbok.")).toBeVisible();
  });

  it("holds a text share's sheet the same way while it saves", async () => {
    const user = userEvent.setup();
    let answer: () => void = () => undefined;
    const native = emptyApp();
    const request = native.request.getMockImplementation()!;
    native.request.mockImplementation((sent) =>
      sent.path === "/companion/v1/tasks"
        ? new Promise((resolve) => (answer = () => resolve(ok({ task: {} }))))
        : request(sent),
    );
    const host = platform();
    mountApp(native, host);
    await waitFor(() => expect(native.takeShare).toHaveBeenCalled());
    act(() => native.receiveShare({ title: "First", text: "First" }));
    await user.click(
      await screen.findByRole("button", { name: shareLabelsSv.save }),
    );

    act(() => {
      host.pressBack();
    });
    await act(async () => {
      native.receiveShare({ title: "Second", text: "Second" });
      await new Promise((done) => setTimeout(done, 0));
    });

    expect(screen.getByLabelText(shareLabelsSv.titleLabel)).toHaveValue(
      "First",
    );
    await act(async () => {
      answer();
      await new Promise((done) => setTimeout(done, 0));
    });
    await user.click(
      await screen.findByRole("button", { name: shareLabelsSv.done }),
    );
    expect(screen.getByLabelText(shareLabelsSv.titleLabel)).toHaveValue(
      "Second",
    );
  });

  it("passes over a picture the server refuses for good and says so", async () => {
    const native = fakeNative(() => ok({}));
    native.uploadJournalPhoto
      .mockImplementationOnce(() => Promise.resolve({ status: 422, body: {} }))
      .mockImplementation(() => Promise.resolve(added()));
    const user = userEvent.setup();
    sheet(native);
    await screen.findByRole("img", { name: "Foto 2" });

    await user.click(
      screen.getByRole("button", { name: shareLabelsSv.picturesAdd }),
    );

    expect(
      await screen.findByText("1 foto tillagt i dagens dagbok."),
    ).toBeVisible();
    expect(screen.getByText(shareLabelsSv.picturesRefused(1))).toBeVisible();
    expect(native.uploadJournalPhoto).toHaveBeenCalledTimes(2);
  });

  it("stops at a full day and says how many were left out", async () => {
    const native = fakeNative(() => ok({}));
    native.uploadJournalPhoto
      .mockImplementationOnce(() => Promise.resolve(added()))
      .mockImplementation(() => Promise.resolve({ status: 409, body: {} }));
    const user = userEvent.setup();
    sheet(native, { id: 1, count: 3, left: 0 });
    await screen.findByRole("img", { name: "Foto 3" });

    await user.click(
      screen.getByRole("button", { name: shareLabelsSv.picturesAdd }),
    );

    expect(
      await screen.findByText(shareLabelsSv.picturesDayFull(2)),
    ).toBeVisible();
    expect(screen.getByText("1 foto tillagt i dagens dagbok.")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: shareLabelsSv.retry }),
    ).toBeNull();
    expect(native.uploadJournalPhoto).toHaveBeenCalledTimes(2);
  });

  it("says when a picture is too large to open", async () => {
    const native = fakeNative(() => ok({}));
    native.readSharedPicture.mockImplementation(({ index }) =>
      index === 0
        ? Promise.reject(nativeError("too_large"))
        : Promise.resolve({ data: btoa("fine") }),
    );
    sheet(native);

    expect(
      await screen.findByText(shareLabelsSv.picturesTooLarge(1)),
    ).toBeVisible();
  });
});
