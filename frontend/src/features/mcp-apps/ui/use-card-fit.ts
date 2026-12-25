import { useLayoutEffect, useState, type RefObject } from "react";

/** The height an inline decision card may take whole: with the card's foot under it, it stays within one phone screen. */
const MAX_WHOLE_CARD = 480;

/** Set on a card drawn short (its texts clamped); the measuring takes it off to read the whole height. */
export const SHORT = "data-short";

/**
 * Whether a card fits with every text whole: measured without its clamps before it is first painted, and again when its
 * size changes or a font has loaded. `undefined` until that is known: before the first measure, for other `content`
 * than the measured, while `on` is false, without ResizeObserver, and where nothing is laid out. A caller that offers
 * an approval treats "not known" as "does not fit".
 */
export function useCardFit(
  root: RefObject<HTMLElement | null>,
  content: string,
  on: boolean,
): boolean | undefined {
  const [measured, setMeasured] = useState<{
    content: string;
    fits: boolean;
  }>();
  useLayoutEffect(() => {
    const node = root.current;
    if (!on || !node || typeof ResizeObserver === "undefined") return undefined;
    const measure = () => {
      const short = node.getAttribute(SHORT);
      node.removeAttribute(SHORT);
      const height = node.offsetHeight;
      if (short !== null) node.setAttribute(SHORT, short);
      const fits = height > 0 && height <= MAX_WHOLE_CARD;
      setMeasured((now) =>
        now?.content === content && now.fits === fits ? now : { content, fits },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    // A font that arrives late can wrap a clamped text further without changing the card's height.
    const { fonts } = document as { fonts?: FontFaceSet };
    fonts?.addEventListener("loadingdone", measure);
    return () => {
      observer.disconnect();
      fonts?.removeEventListener("loadingdone", measure);
    };
  }, [root, content, on]);
  return on && measured?.content === content ? measured.fits : undefined;
}
