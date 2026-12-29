/**
 * Said before the Back that would close the app while a journal photo has not been uploaded: such a photo lives in the
 * page only (photo-transport.ts), so closing loses it. The first Back shows the notice, the next one leaves.
 */
import {
  useCallback,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import {
  unsentPhotoCount,
  watchUploads,
} from "@/features/journal-app/photo-transport";
import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { Button } from "@/features/mcp-apps/ui/button";
import { unsentPhotosLabels } from "./unsent-photos-labels";

/** The notice, and what Back asks when nothing else takes it: true when the warning is shown in place of leaving. */
export function useUnsentPhotoWarning(
  locale: AppLocale,
): [ReactNode, () => boolean] {
  const count = useSyncExternalStore(watchUploads, unsentPhotoCount);
  const [shown, setShown] = useState(false);
  const t = unsentPhotosLabels[locale];
  // A ref, so that the next Back sees the warning also before the page has drawn it.
  const warned = useRef(false);
  const warn = useCallback(() => {
    if (warned.current || unsentPhotoCount() === 0) return false;
    warned.current = true;
    setShown(true);
    return true;
  }, []);
  const dismiss = () => {
    warned.current = false;
    setShown(false);
  };
  const notice =
    shown && count > 0 ? (
      <div role="status" className="mobile-link-notice" lang={locale}>
        <p className="mobile-link-notice__text">{t.closing(count)}</p>
        <Button variant="quiet" onClick={dismiss}>
          {t.ok}
        </Button>
      </div>
    ) : null;
  return [notice, warn];
}
