import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  forgetPhotoUploads,
  unsentPhotoCount,
} from "@/features/journal-app/photo-transport";
import { JournalRoom } from "@/features/journal-app/room";
import type { RoomTransport } from "@/features/mcp-apps/room-types";
import { HostToolError } from "@/features/mcp-apps/bridge";
import { day, entry } from "@tests/helpers/journal-app-fixtures";

vi.mock("@/features/journal-app/photo-shrink", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/features/journal-app/photo-shrink")
  >()),
  shrinkPhoto: vi.fn(() =>
    Promise.resolve({
      photo: "UEhPVE8=",
      thumbnail: "VEhVTUI=",
      width: 2048,
      height: 1536,
      mediaType: "image/jpeg",
    }),
  ),
}));

const photoId = "019f0000-0000-7000-8000-0000000000f1";
const date = "2026-10-24";

const record = (alt: string | null) => ({
  id: photoId,
  alt_text: alt,
  alt_text_by: alt ? "you" : null,
  byte_size: 100,
  camera: null,
  entry_id: null,
  height: 1536,
  journal_date: date,
  location: null,
  media_type: "image/jpeg",
  orientation: null,
  position: 0,
  taken_at: null,
  version: 1,
  width: 2048,
});

beforeEach(() => {
  document.head.innerHTML = '<meta name="sidekick-app-locale" content="en">';
});
afterEach(() => {
  document.head.innerHTML = "";
  forgetPhotoUploads();
});

function hostOf(options: {
  ids?: string[];
  add?: () => Promise<unknown>;
  supportsTool?: (name: string) => boolean;
}) {
  const ids = options.ids ?? [];
  const call = vi.fn<(name: string, args?: object) => Promise<unknown>>(
    (name, args) => {
      if (name === "get_journal_day")
        return Promise.resolve({
          ...day(date, [entry]),
          day_attachments: { count: ids.length, ids },
        });
      if (name === "get_journal_photo")
        return Promise.resolve({
          photo: record("A bridge at dusk"),
          size: (args as { size: string }).size,
          data: "/9j/4AAQ",
        });
      if (name === "add_journal_photo")
        return (
          options.add?.() ?? Promise.resolve({ photo: record("A bridge") })
        );
      return Promise.reject(new Error(`unexpected ${name}`));
    },
  );
  const transport = {
    call,
    requestDisplayMode: vi.fn().mockResolvedValue("fullscreen"),
    updateModelContext: vi.fn().mockResolvedValue(undefined),
    ...(options.supportsTool ? { supportsTool: options.supportsTool } : {}),
  } as unknown as RoomTransport;
  return { call, transport };
}

const photosOf = (call: ReturnType<typeof hostOf>["call"], name: string) =>
  call.mock.calls.filter(([tool]) => tool === name);

function renderDay(transport: RoomTransport) {
  return render(<JournalRoom mode="full" transport={transport} />);
}

describe("the day's photos", () => {
  it("draws the day's photos as named tiles from their thumbnails", async () => {
    const { call, transport } = hostOf({ ids: [photoId] });
    renderDay(transport);

    const tile = await screen.findByRole("img", { name: "A bridge at dusk" });
    expect(tile).toHaveAttribute("src", "data:image/jpeg;base64,/9j/4AAQ");
    expect(call).toHaveBeenCalledWith("get_journal_photo", {
      photo_id: photoId,
      size: "thumb",
    });
    expect(screen.getByRole("list", { name: "Photos" })).toBeInTheDocument();
  });

  it("opens the large photo in the viewer and comes back to the day", async () => {
    const { call, transport } = hostOf({ ids: [photoId] });
    renderDay(transport);
    await userEvent.click(
      await screen.findByRole("button", { name: "A bridge at dusk" }),
    );

    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("get_journal_photo", {
        photo_id: photoId,
        size: "photo",
      }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: /The day/ }),
    );
    expect(
      await screen.findByRole("button", { name: /Add photo/ }),
    ).toBeVisible();
  });

  it("adds a photo with its caption, once, and reads the day again", async () => {
    const { call, transport } = hostOf({});
    const { container } = renderDay(transport);
    await userEvent.click(
      await screen.findByRole("button", { name: /Add photo/ }),
    );
    const input = container.querySelector<HTMLInputElement>(
      'input[type="file"]',
    ) as HTMLInputElement;
    fireEvent.change(input, {
      target: {
        files: [new File(["x"], "IMG_1.jpg", { type: "image/jpeg" })],
      },
    });

    const caption = await screen.findByLabelText("Caption (optional)");
    await userEvent.type(caption, "A bridge");
    await userEvent.click(
      screen.getByRole("button", { name: "Add to the day" }),
    );

    await waitFor(() =>
      expect(photosOf(call, "add_journal_photo")).toHaveLength(1),
    );
    expect(photosOf(call, "add_journal_photo")[0]?.[1]).toMatchObject({
      journal_date: date,
      photo: "UEhPVE8=",
      thumbnail: "VEhVTUI=",
      alt_text: "A bridge",
    });
    expect(await screen.findByText("Photo added to the day")).toBeVisible();
    // The day is read once to open and once again after the photo.
    await waitFor(() =>
      expect(photosOf(call, "get_journal_day")).toHaveLength(2),
    );
  });

  it("sends the same key when the same photo is tried again after a failure", async () => {
    const add = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new HostToolError("internal_error"))
      .mockResolvedValue({ photo: record(null) });
    const { call, transport } = hostOf({ add });
    const { container } = renderDay(transport);
    await userEvent.click(
      await screen.findByRole("button", { name: /Add photo/ }),
    );
    fireEvent.change(
      container.querySelector('input[type="file"]') as HTMLInputElement,
      { target: { files: [new File(["x"], "a.jpg", { type: "image/jpeg" })] } },
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Add to the day" }),
    );
    expect(
      await screen.findByText("Couldn’t add the photo. Don’t close the app."),
    ).toBeVisible();
    // The photo is only here: the phone counts it before it lets the pairing go.
    expect(unsentPhotoCount()).toBe(1);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() =>
      expect(photosOf(call, "add_journal_photo")).toHaveLength(2),
    );
    await waitFor(() => expect(unsentPhotoCount()).toBe(0));
    const [first, second] = photosOf(call, "add_journal_photo").map(
      ([, args]) => (args as { idempotency_key: string }).idempotency_key,
    );
    expect(first).toBeTruthy();
    expect(second).toBe(first);
  });

  async function chooseAndSend(container: HTMLElement) {
    await userEvent.click(
      await screen.findByRole("button", { name: /Add photo/ }),
    );
    fireEvent.change(
      container.querySelector('input[type="file"]') as HTMLInputElement,
      { target: { files: [new File(["x"], "a.jpg", { type: "image/jpeg" })] } },
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Add to the day" }),
    );
  }

  it("keeps a failed upload while the view is left, and sends it again with the same key", async () => {
    const add = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new HostToolError("internal_error"))
      .mockResolvedValue({ photo: record(null) });
    const { call, transport } = hostOf({ add });
    const first = renderDay(transport);
    await chooseAndSend(first.container);
    await screen.findByRole("alert");
    first.unmount();
    expect(unsentPhotoCount()).toBe(1);

    renderDay(transport);
    await userEvent.click(
      await screen.findByRole("button", { name: "Try again" }),
    );

    expect(await screen.findByText("Photo added to the day")).toBeVisible();
    expect(unsentPhotoCount()).toBe(0);
    const keys = photosOf(call, "add_journal_photo").map(
      ([, args]) => (args as { idempotency_key: string }).idempotency_key,
    );
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it("shows a running upload again after the view was left, and its arrival", async () => {
    let arrive: (value: unknown) => void = () => undefined;
    const { call, transport } = hostOf({
      add: () => new Promise((resolve) => (arrive = resolve)),
    });
    const first = renderDay(transport);
    await chooseAndSend(first.container);
    first.unmount();
    expect(unsentPhotoCount()).toBe(1);

    renderDay(transport);
    expect(await screen.findByText("Adding the photo…")).toBeVisible();
    arrive({ photo: record(null) });

    expect(await screen.findByText("Photo added to the day")).toBeVisible();
    await waitFor(() =>
      expect(photosOf(call, "get_journal_day")).toHaveLength(3),
    );
    expect(screen.queryByText("Adding the photo…")).toBeNull();
  });

  it("tells the owner when the file is no picture, and offers nothing without the photo tools", async () => {
    const { shrinkPhoto, ShrinkError } =
      await import("@/features/journal-app/photo-shrink");
    vi.mocked(shrinkPhoto).mockRejectedValueOnce(new ShrinkError("unreadable"));
    const { transport } = hostOf({});
    const { container, unmount } = renderDay(transport);
    await userEvent.click(
      await screen.findByRole("button", { name: /Add photo/ }),
    );
    fireEvent.change(
      container.querySelector('input[type="file"]') as HTMLInputElement,
      { target: { files: [new File(["x"], "a.txt", { type: "text/plain" })] } },
    );
    expect(
      await screen.findByText("That file isn’t a picture that can be used."),
    ).toBeVisible();
    unmount();

    const without = hostOf({
      supportsTool: (name) => name !== "add_journal_photo",
    });
    renderDay(without.transport);
    await screen.findByText(entry.title);
    expect(screen.queryByRole("button", { name: /Add photo/ })).toBeNull();
  });
});

describe("changing and removing a photo", () => {
  /** A host with one photo on the day that keeps its own record of it, as the server does. */
  function photoHost(
    options: {
      fail?: (name: string) => Error | undefined;
      supportsTool?: (name: string) => boolean;
    } = {},
  ) {
    let stored = record("A bridge at dusk");
    let trashed = false;
    const call = vi.fn<(name: string, args?: object) => Promise<unknown>>(
      (name, args) => {
        const failure = options.fail?.(name);
        if (failure) return Promise.reject(failure);
        const sent = (args ?? {}) as {
          size?: string;
          changes?: { alt_text?: string };
        };
        if (name === "get_journal_day")
          return Promise.resolve({
            ...day(date, [entry]),
            day_attachments: trashed
              ? { count: 0, ids: [] }
              : { count: 1, ids: [photoId] },
          });
        if (name === "get_journal_photo")
          return Promise.resolve({
            photo: stored,
            size: sent.size,
            data: "/9j/4AAQ",
          });
        if (name === "update_journal_photo") {
          stored = {
            ...record(sent.changes?.alt_text ?? null),
            version: stored.version + 1,
          };
          return Promise.resolve({ photo: stored });
        }
        if (name === "trash_journal_photo") {
          trashed = true;
          return Promise.resolve({ id: photoId, in_trash: true, version: 7 });
        }
        if (name === "restore_journal_photo") {
          trashed = false;
          return Promise.resolve({ id: photoId, in_trash: false, version: 8 });
        }
        return Promise.reject(new Error(`unexpected ${name}`));
      },
    );
    const transport = {
      call,
      requestDisplayMode: vi.fn().mockResolvedValue("fullscreen"),
      updateModelContext: vi.fn().mockResolvedValue(undefined),
      ...(options.supportsTool ? { supportsTool: options.supportsTool } : {}),
    } as unknown as RoomTransport;
    return { call, transport };
  }

  async function choose(action: string) {
    await userEvent.click(
      await screen.findByRole("button", { name: "A bridge at dusk" }),
    );
    const more = await screen.findByRole("button", { name: "More options" });
    await userEvent.click(more);
    const item = await screen.findByRole("button", { name: action });
    await waitFor(() => expect(item).toBeEnabled());
    await userEvent.click(item);
    return more;
  }

  const sentTo = (call: ReturnType<typeof photoHost>["call"], name: string) =>
    photosOf(call, name).map(([, args]) => args as Record<string, unknown>);

  it("saves a new caption at the photo's version and gives the focus back to the menu", async () => {
    const { call, transport } = photoHost();
    renderDay(transport);
    const more = await choose("Edit caption");

    const field = screen.getByLabelText("Caption (optional)");
    expect(field).toHaveFocus();
    expect(field).toHaveValue("A bridge at dusk");
    await userEvent.clear(field);
    await userEvent.type(field, "The old bridge{Enter}");

    await waitFor(() => expect(more).toHaveFocus());
    expect(sentTo(call, "update_journal_photo")).toEqual([
      {
        photo_id: photoId,
        changes: { alt_text: "The old bridge" },
        expected_version: 1,
        idempotency_key: expect.any(String) as string,
      },
    ]);
    expect(screen.getByRole("figure")).toHaveTextContent("The old bridge");
  });

  it("removes the caption when the field is emptied, and leaves it on Escape", async () => {
    const { call, transport } = photoHost();
    renderDay(transport);
    await choose("Edit caption");
    await userEvent.type(
      screen.getByLabelText("Caption (optional)"),
      " changed{Escape}",
    );
    expect(sentTo(call, "update_journal_photo")).toEqual([]);
    // The viewer is still open, with the caption as it was.
    expect(screen.getByRole("figure")).toHaveTextContent("A bridge at dusk");

    await userEvent.click(screen.getByRole("button", { name: "More options" }));
    await userEvent.click(screen.getByRole("button", { name: "Edit caption" }));
    await userEvent.clear(screen.getByLabelText("Caption (optional)"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(sentTo(call, "update_journal_photo")[0]).toMatchObject({
        changes: {},
        clear: ["alt_text"],
      }),
    );
  });

  it("reads the photo again after a conflict and keeps what was typed", async () => {
    let stale = true;
    const { call, transport } = photoHost({
      fail: (name) => {
        if (name !== "update_journal_photo" || !stale) return undefined;
        stale = false;
        return new HostToolError("conflict");
      },
    });
    renderDay(transport);
    await choose("Edit caption");
    const field = screen.getByLabelText("Caption (optional)");
    await userEvent.type(field, " again{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "changed elsewhere",
    );
    expect(field).toHaveValue("A bridge at dusk again");
    await waitFor(() =>
      expect(
        sentTo(call, "get_journal_photo").filter((a) => a.size === "thumb"),
      ).toHaveLength(2),
    );
  });

  it("removes a photo without a question and takes it back with Undo", async () => {
    const { call, transport } = photoHost();
    renderDay(transport);
    await choose("Remove photo");

    const undo = await screen.findByRole("button", { name: "Undo" });
    expect(undo).toHaveFocus();
    expect(screen.getByText("Photo removed.")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "A bridge at dusk" }),
    ).toBeNull();
    expect(sentTo(call, "trash_journal_photo")).toEqual([
      {
        photo_id: photoId,
        expected_version: 1,
        idempotency_key: expect.any(String) as string,
      },
    ]);

    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "A bridge at dusk" }),
      ).toHaveFocus(),
    );
    expect(sentTo(call, "restore_journal_photo")[0]).toMatchObject({
      photo_id: photoId,
      expected_version: 7,
    });
    expect(screen.queryByText("Photo removed.")).toBeNull();
  });

  it("offers a failed removal again with the same key", async () => {
    let failing = true;
    const { call, transport } = photoHost({
      fail: (name) => {
        if (name !== "trash_journal_photo" || !failing) return undefined;
        failing = false;
        return new HostToolError("internal_error");
      },
    });
    renderDay(transport);
    await choose("Remove photo");
    expect(await screen.findByText("Couldn’t remove the photo.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    await screen.findByText("Photo removed.");
    const [first, second] = sentTo(call, "trash_journal_photo");
    expect(second?.idempotency_key).toBe(first?.idempotency_key);
  });

  it("offers no change where the host has no tool for it", async () => {
    const { transport } = photoHost({
      supportsTool: (name) =>
        name !== "update_journal_photo" && name !== "restore_journal_photo",
    });
    renderDay(transport);
    await userEvent.click(
      await screen.findByRole("button", { name: "A bridge at dusk" }),
    );
    await screen.findByRole("button", { name: /The day/ });
    expect(screen.queryByRole("button", { name: "More options" })).toBeNull();
  });
});

describe("a write that ends after the owner moved on", () => {
  const otherId = "019f0000-0000-7000-8000-0000000000f2";
  const names: Record<string, string> = {
    [photoId]: "A bridge at dusk",
    [otherId]: "A red door",
  };
  type Answer = {
    name: string;
    args: Record<string, unknown>;
    fail: () => void;
    succeed: () => void;
  };

  /** A day with two photos whose writes wait until the test answers them. */
  function slowHost() {
    const trashed = new Set<string>();
    const captions = { ...names };
    const writes: Answer[] = [];
    const call = vi.fn<(name: string, args?: object) => Promise<unknown>>(
      (name, args) => {
        const sent = (args ?? {}) as Record<string, unknown>;
        const id = sent.photo_id as string;
        const stored = () => ({ ...record(captions[id]!), id });
        if (name === "get_journal_day") {
          const ids = [photoId, otherId].filter((one) => !trashed.has(one));
          return Promise.resolve({
            ...day(date, [entry]),
            day_attachments: { count: ids.length, ids },
          });
        }
        if (name === "get_journal_photo")
          return Promise.resolve({
            photo: stored(),
            size: sent.size,
            data: "/9j/4AAQ",
          });
        if (!name.endsWith("_journal_photo"))
          return Promise.reject(new Error(`unexpected ${name}`));
        return new Promise((resolve, reject) => {
          writes.push({
            name,
            args: sent,
            fail: () => reject(new HostToolError("internal")),
            succeed: () => {
              if (name === "trash_journal_photo") trashed.add(id);
              if (name === "restore_journal_photo") trashed.delete(id);
              if (name === "update_journal_photo") {
                captions[id] = (sent.changes as { alt_text: string }).alt_text;
                resolve({ photo: stored() });
              } else resolve({ id, version: 2 });
            },
          });
        });
      },
    );
    const transport = {
      call,
      requestDisplayMode: vi.fn().mockResolvedValue("fullscreen"),
      updateModelContext: vi.fn().mockResolvedValue(undefined),
    } as unknown as RoomTransport;
    return { call, transport, writes };
  }

  const button = (name: string) => screen.getByRole("button", { name });
  const press = async (name: string | RegExp) =>
    userEvent.click(await screen.findByRole("button", { name }));
  const figure = () => screen.getByRole("figure");
  const answer = (one: Answer, how: "fail" | "succeed") =>
    act(async () => {
      one[how]();
      // Every step of the answer's promise chain has run before the next look at the page.
      await new Promise((done) => setTimeout(done, 0));
    });

  async function choose(photo: string, action: string) {
    await press(photo);
    await press("More options");
    const item = await screen.findByRole("button", { name: action });
    await waitFor(() => expect(item).toBeEnabled());
    await userEvent.click(item);
  }

  it("says a failed removal on its own photo, and Try again removes that one", async () => {
    const { transport, writes } = slowHost();
    renderDay(transport);
    await choose("A bridge at dusk", "Remove photo");
    await press("Next photo");
    await answer(writes[0]!, "fail");

    expect(figure()).toContainElement(
      screen.getByRole("img", { name: "A red door" }),
    );
    expect(screen.queryByRole("alert")).toBeNull();

    await press("Previous photo");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn’t remove the photo.",
    );
    await press("Try again");
    expect(writes[1]!.args.photo_id).toBe(photoId);
    expect(writes[1]!.args.idempotency_key).toBe(
      writes[0]!.args.idempotency_key,
    );
  });

  it("keeps the viewer on the photo now shown when the removal of another one arrives", async () => {
    const { transport, writes } = slowHost();
    renderDay(transport);
    await choose("A bridge at dusk", "Remove photo");
    await press("Next photo");
    await answer(writes[0]!, "succeed");

    await waitFor(() => expect(figure()).toBeInTheDocument());
    expect(screen.getByRole("img", { name: "A red door" })).toBeVisible();
  });

  it("says a removal that failed after the viewer was closed, with the way to the photo", async () => {
    const { transport, writes } = slowHost();
    renderDay(transport);
    await choose("A bridge at dusk", "Remove photo");
    await press(/The day/);
    await answer(writes[0]!, "fail");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn’t remove the photo.",
    );
    await press("Show photo");
    expect(screen.getByRole("img", { name: "A bridge at dusk" })).toBeVisible();
  });

  it("brings a failed caption save to the owner with the text, after a step and a close", async () => {
    const { transport, writes } = slowHost();
    renderDay(transport);
    await choose("A bridge at dusk", "Edit caption");
    const field = screen.getByLabelText("Caption (optional)");
    await userEvent.clear(field);
    await userEvent.type(field, "The old bridge{Enter}");
    await press("Next photo");
    expect(screen.queryByLabelText("Caption (optional)")).toBeNull();
    await press(/The day/);
    await answer(writes[0]!, "fail");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn’t save the caption.",
    );
    await press("Show photo");
    expect(screen.getByLabelText("Caption (optional)")).toHaveValue(
      "The old bridge",
    );
    await userEvent.click(button("Save"));
    expect(writes[1]!.args).toEqual(writes[0]!.args);
    await answer(writes[1]!, "succeed");
    await waitFor(() =>
      expect(screen.queryByLabelText("Caption (optional)")).toBeNull(),
    );
    expect(figure()).toHaveTextContent("The old bridge");
  });

  it("forgets the typed text when a failed caption save is cancelled", async () => {
    const { transport, writes } = slowHost();
    renderDay(transport);
    await choose("A bridge at dusk", "Edit caption");
    await userEvent.type(
      screen.getByLabelText("Caption (optional)"),
      " again{Enter}",
    );
    await answer(writes[0]!, "fail");
    await userEvent.click(button("Cancel"));
    await press(/The day/);

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("can take back each removed photo, the latest first", async () => {
    const { transport, writes } = slowHost();
    renderDay(transport);
    await choose("A bridge at dusk", "Remove photo");
    await answer(writes[0]!, "succeed");
    await choose("A red door", "Remove photo");
    await answer(writes[1]!, "succeed");

    expect(screen.getByText("2 photos removed.")).toBeVisible();
    await press("Undo");
    await answer(writes[2]!, "succeed");
    expect(writes[2]!.args.photo_id).toBe(otherId);
    await press("Undo");
    await answer(writes[3]!, "succeed");
    expect(writes[3]!.args.photo_id).toBe(photoId);
    expect(
      await screen.findByRole("button", { name: "A bridge at dusk" }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});
