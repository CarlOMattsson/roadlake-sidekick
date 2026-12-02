/**
 * get_priorities / set_priorities in the shape issue #62 gives, for the simulated host and the view tests. Neutral,
 * synthetic data only: no line of a real board.
 * Typed by the generated tool results, so a contract change breaks these fixtures first.
 */
import type {
  PrioritiesBoard,
  PrioritiesWrite,
  PriorityEntry,
  StartPriorities,
} from "../../src/features/start-app/priorities/model";

const pid = (n: number) =>
  `019f0000-0000-7000-8000-${String(1200 + n).padStart(12, "0")}`;

export const prioIds = {
  thesis: pid(1),
  dinners: pid(2),
  runs: pid(3),
  spanish: pid(4),
  garden: pid(5),
  reading: pid(6),
  sideProjects: pid(7),
  podcast: pid(8),
  newCar: pid(9),
  ended: pid(20),
  endedMoved: pid(21),
};

const entry = (
  id: string,
  title: string,
  extra: Partial<PriorityEntry> = {},
): PriorityEntry => ({
  id,
  title,
  note: null,
  interpretation: null,
  links: [],
  written_by: "you",
  active_from: "2026-11-02T08:00:00Z",
  ...extra,
});

export const linkIds = {
  project: pid(100),
  contact: pid(102),
  area: pid(101),
  task: pid(103),
};

/**
 * A full board: three in each tier. "Avsluta uppsatsen" has Claude's reading, a confirmed project and an assumed
 * contact; "Trädgården" a confirmed area; "Familjemiddagar" only a reading; the rest are text only, which is normal.
 */
export const fullBoard: PrioritiesBoard = {
  version: 7,
  reviewed_at: "2026-11-12T09:00:00Z",
  top: [
    entry(prioIds.thesis, "Avsluta uppsatsen", {
      note: "Första utkastet klart före jul",
      interpretation:
        "Jag tolkar det som projektet Uppsatsen och de öppna uppgifterna med Handledaren",
      links: [
        {
          kind: "project",
          id: linkIds.project,
          label: "Uppsatsen",
          trashed: false,
          status: "verified",
        },
        {
          kind: "contact",
          id: linkIds.contact,
          label: "Handledaren",
          trashed: false,
          status: "unverified",
        },
      ],
    }),
    entry(prioIds.dinners, "Familjemiddagar varje söndag", {
      interpretation: "Tid med familjen, inget särskilt projekt",
    }),
    entry(prioIds.runs, "Morgonlöpning tre dagar i veckan", {
      written_by: "claude",
    }),
  ],
  important: [
    entry(prioIds.spanish, "Lära mig spanska", {
      note: "En halvtimme om dagen",
    }),
    entry(prioIds.garden, "Trädgården", {
      links: [
        {
          kind: "domain",
          id: linkIds.area,
          label: "Hemmet",
          status: "verified",
          trashed: false,
        },
      ],
    }),
    entry(prioIds.reading, "Läsa en bok i månaden", {
      links: [
        {
          kind: "task",
          id: linkIds.task,
          label: "Boklistan",
          status: "verified",
          trashed: true,
        },
      ],
    }),
  ],
  not_now: [
    entry(prioIds.sideProjects, "Nya sidoprojekt"),
    entry(prioIds.podcast, "Starta en podd"),
    entry(prioIds.newCar, "Byta bil"),
  ],
  history: null,
};

/** A board with room: two, one and none. */
export const partBoard: PrioritiesBoard = {
  version: 3,
  reviewed_at: "2026-11-20T09:00:00Z",
  top: fullBoard.top.slice(0, 2),
  important: fullBoard.important.slice(0, 1),
  not_now: [],
  history: null,
};

export const emptyBoard: PrioritiesBoard = {
  version: 1,
  reviewed_at: null,
  top: [],
  important: [],
  not_now: [],
  history: null,
};

/** The board with history (get_priorities with include_history). */
export const withHistory = (board: PrioritiesBoard): PrioritiesBoard => ({
  ...board,
  history: [
    {
      ...entry(prioIds.ended, "Flytta till lägenheten"),
      tier: "top",
      active_from: "2026-09-12T08:00:00Z",
      active_until: "2026-11-03T08:00:00Z",
      ended_reason: "removed",
    },
  ],
});

/** The board after one change, at the next version (what set_priorities answers). */
export function written(
  board: PrioritiesBoard,
  change: (copy: PrioritiesBoard) => void,
): PrioritiesWrite {
  const copy: PrioritiesBoard = {
    ...board,
    version: board.version + 1,
    top: [...board.top],
    important: [...board.important],
    not_now: [...board.not_now],
  };
  change(copy);
  return {
    ...copy,
    applied: [{ op: "confirm", id: null, tier: null, succeeded_by: null }],
  };
}

/** get_start's compact `priorities` part of a board: ids, titles and link kinds only. */
export const startPart = (board: PrioritiesBoard): StartPriorities => {
  const compact = (entries: PriorityEntry[]) =>
    entries.map(({ id, title, links }) => ({
      id,
      title,
      links: links.map(({ kind, status }) => ({ kind, status })),
    }));
  return {
    version: board.version,
    top: compact(board.top),
    important: compact(board.important),
    not_now: compact(board.not_now),
  };
};

/** An entry as the server opens it on add or move (a new id). */
export const opened = (n: number, title: string): PriorityEntry =>
  entry(pid(300 + n), title);
