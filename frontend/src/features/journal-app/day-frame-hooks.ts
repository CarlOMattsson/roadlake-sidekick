import { useEffect, useRef, useState } from "react";
import type {
  EntryDay,
  JournalDay,
  JournalFrame,
  JournalTransport,
} from "./transport";

type DayFrameValue = Extract<JournalFrame, { kind: "day" }>;

/** Reads the shown day again after a change of its own (a photo added) and puts the answer in the frame; a failed read leaves it. */
export function rereadDay(
  frame: DayFrameValue,
  transport: JournalTransport,
  mounted: { current: boolean },
  onChange: (next: JournalFrame) => void,
) {
  transport.getDay(frame.page.journal_date).then(
    (page: JournalDay) => {
      if (mounted.current) onChange({ ...frame, page });
    },
    () => undefined,
  );
}

/**
 * A changed refreshKey reads the shown day again, in place: no day change, no loading state, and the
 * expanded day and the scroll position stay. A read that lands after the owner moved on is dropped.
 */
export function useDayRefresh(
  refreshKey: number | undefined,
  mounted: { current: boolean },
  current: {
    frame: DayFrameValue;
    loading: boolean;
    transport: JournalTransport;
    onChange: (next: JournalFrame) => void;
  },
) {
  // The latest values, so the read below uses the day as it is when the request arrives.
  const latest = useRef(current);
  useEffect(() => {
    latest.current = current;
  });
  const refreshAtMount = useRef(refreshKey);
  useEffect(() => {
    if (refreshKey === refreshAtMount.current) return;
    refreshAtMount.current = refreshKey;
    const shown = latest.current;
    // A day the owner is moving to is read by its own step; that read replaces the frame.
    if (shown.loading) return;
    shown.transport.getDay(shown.frame.page.journal_date).then(
      (next: JournalDay) => {
        if (!mounted.current || latest.current.frame !== shown.frame) return;
        shown.onChange({ ...shown.frame, page: next });
      },
      () => undefined,
    );
  }, [refreshKey, mounted]);
}

/**
 * The days that hold entries in the strip's week, and how many each holds: the range read, with the day the view has
 * read deciding its own. The rail's calendar reads its own month, so the strip's week is not read there.
 */
export function useStripEntries(
  transport: JournalTransport,
  range: { from: string | undefined; to: string | undefined } | undefined,
  refreshKey: number | undefined,
  page: { journal_date: string; entries: readonly unknown[] },
): { days: string[]; counts: Record<string, number> } {
  const read = useEntryDates(
    transport,
    range?.from,
    range?.to,
    refreshKey,
  ).filter((day) => day.date !== page.journal_date);
  if (page.entries.length > 0)
    read.push({ date: page.journal_date, count: page.entries.length });
  return {
    days: read.map((day) => day.date),
    counts: Object.fromEntries(read.map((day) => [day.date, day.count])),
  };
}

/**
 * The days with entries (and how many each holds) behind the dots in the strip: one list_journal_entries read per shown seven
 * days, again on a refresh. Kept per range, so stepping back to seven days already read shows their dots at once
 * while they are read again.
 */
export function useEntryDates(
  transport: JournalTransport,
  rangeFrom: string | undefined,
  rangeTo: string | undefined,
  refreshKey: number | undefined,
): EntryDay[] {
  const latestTransport = useRef(transport);
  useEffect(() => {
    latestTransport.current = transport;
  });
  const [entryDates, setEntryDates] = useState<Record<string, EntryDay[]>>({});
  useEffect(() => {
    const list = latestTransport.current.listEntryDates;
    if (!list || !rangeFrom || !rangeTo) return;
    const range = `${rangeFrom}/${rangeTo}`;
    let current = true;
    list(rangeFrom, rangeTo).then(
      (days) => {
        if (current) setEntryDates((known) => ({ ...known, [range]: days }));
      },
      // A failed read leaves the dots as they were: the day the view has read still gets its own.
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [rangeFrom, rangeTo, refreshKey]);
  return entryDates[`${rangeFrom}/${rangeTo}`] ?? [];
}
