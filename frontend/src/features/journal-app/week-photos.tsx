import { useEffect, useRef, useState } from "react";
import { PhotoStrip } from "../mcp-apps/ui/photos";
import type { JournalLabels } from "./labels";
import { tileOf, type PhotoLayer } from "./photo-layer";
import type { Thumbnails } from "./use-thumbnails";
import "./day-photos.css";

/** How many tiles a day's strip holds; with more photos the last one is "+n". */
const STRIP = 4;

/** Whether the element has come within sight, and stays so; at once where the engine cannot say. */
function useSeen() {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(
    () => typeof IntersectionObserver === "undefined",
  );
  useEffect(() => {
    const node = ref.current;
    if (seen || !node) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
      },
      { rootMargin: "200px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [seen]);
  return { ref, seen };
}

/**
 * A day's photos in the week: one row of small tiles under the day's entries, so it never pushes them down. The tiles
 * take their place from the start and their thumbnails are read when the row comes into sight.
 */
export function WeekPhotos({
  date,
  layer,
  thumbnails,
  labels: t,
}: {
  date: string;
  layer: PhotoLayer;
  thumbnails: Thumbnails;
  labels: JournalLabels;
}) {
  const { ref, seen } = useSeen();
  const ids = layer.visible(date);
  const shownIds = ids.slice(0, STRIP);
  const key = shownIds.join(",");
  const { want } = thumbnails;
  useEffect(() => {
    if (seen && key) want(key.split(","));
  }, [seen, key, want]);
  const missing = thumbnails.failed.filter((id) => shownIds.includes(id));
  return (
    <div ref={ref} className="journal-week-photos">
      {layer.notice(date)}
      <PhotoStrip
        photos={ids.map((id) => tileOf(id, date, thumbnails.photos.get(id)))}
        locale={t.dateLocale}
        size={40}
        max={STRIP}
        onOpen={(id) => layer.openPhoto(date, id)}
      />
      {missing.length > 0 && (
        <p role="status" className="journal-muted">
          {t.photosLoadFailed}{" "}
          <button
            type="button"
            className="sk-more"
            onClick={() => thumbnails.retry(missing)}
          >
            {t.photosRetry}
          </button>
        </p>
      )}
    </div>
  );
}
