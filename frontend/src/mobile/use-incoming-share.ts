/**
 * What another app shared to Sidekick, as the page holds it: a text, or the count of some pictures. The native side
 * keeps a share until the page takes it (`takeShare`, once), so it is taken when the app starts and again on
 * `shareReceived`, when something is shared to the running app. It is held above the pairing gate: a share that arrives
 * before the phone is paired waits there, and the sheet opens once the app is. A new share takes the sheet over, unless
 * the open one has started saving: then it waits until that one is closed, so nothing half saved is dropped unseen.
 * Nothing is stored; the shares live in this state until their sheets close.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import type {
  SharedPictures,
  SharedText,
  SidekickNativePlugin,
} from "./sidekick-native";

export type IncomingShareNative = Pick<
  SidekickNativePlugin,
  "takeShare" | "addListener"
>;

export type Shared =
  | { text: SharedText; pictures?: never }
  | { pictures: SharedPictures; text?: never };

export type IncomingShare = {
  /** What was shared, with a counter so that a second share opens a fresh sheet. */
  share: (Shared & { n: number }) | undefined;
  /** The sheet closed (saved or cancelled): the next share that waits is shown. */
  clear: () => void;
  /** The sheet has started saving: it keeps its place until it closes. */
  hold: () => void;
};

export function useIncomingShare(native: IncomingShareNative): IncomingShare {
  // The first is on screen; any others wait their turn.
  const [shares, setShares] = useState<
    readonly NonNullable<IncomingShare["share"]>[]
  >([]);
  const held = useRef(false);
  const count = useRef(0);

  useEffect(() => {
    let live = true;
    const take = () => {
      native.takeShare().then(
        ({ share: text, pictures }) => {
          const taken: Shared | undefined = text
            ? { text }
            : pictures
              ? { pictures }
              : undefined;
          if (!live || !taken) return;
          const next = { ...taken, n: (count.current += 1) };
          setShares((now) =>
            held.current || now.length > 1 ? [...now, next] : [next],
          );
        },
        // A phone that cannot answer has nothing shared.
        () => undefined,
      );
    };
    take();
    const handle = native.addListener("shareReceived", take);
    return () => {
      live = false;
      void handle.then((registered) => registered.remove());
    };
  }, [native]);

  const clear = useCallback(() => {
    held.current = false;
    setShares((now) => now.slice(1));
  }, []);
  const hold = useCallback(() => {
    held.current = true;
  }, []);
  return { share: shares[0], clear, hold };
}
