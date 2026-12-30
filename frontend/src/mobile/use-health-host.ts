/**
 * Health on the phone (ADR-018): what the Start room gets to read and answer with, and whether there is any of it. The
 * server decides that; until it has said yes the host is null, and then no line, question, view or row in the settings
 * is drawn. The phone knows that only once the server has been asked, so the app asks when it opens and on every return:
 * the plugin then reads Health Connect and sends what is new, and the room reads again.
 */
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  READ_DAYS,
  type HealthApi,
  type HealthHost,
} from "@/features/start-app/health/transport";
import { ownerDayPlus } from "@/features/mcp-apps/ui/due";
import type { HealthRead } from "@/features/start-app/health/model";
import type { HealthQuestions, SidekickHealthPlugin } from "./health-native";
import {
  readCheckIns,
  readConsents,
  readQuestions,
  lacksRight,
  readSummaries,
  type HealthRequest,
} from "./health-server";

/** The hours that are asked in now: all of them, the day's last after some silent days, or none. */
export function askedHours({
  questions,
  mode,
}: HealthQuestions): HealthRead["hours"] {
  if (mode === "paused") return [];
  const hours = [...questions].sort((a, b) => a.from - b.from);
  return mode === "evening_only" ? hours.slice(-1) : hours;
}

export function createPhoneHealth(
  native: HealthRequest,
  plugin: SidekickHealthPlugin,
): HealthApi {
  return {
    read: async () => {
      const { purposes, held } = await readConsents(native);
      // Restored data is used by nothing until the owner has answered (health-setup.tsx asks).
      if (held) return { held: true };
      const stored = new Set(
        purposes
          .filter(({ state }) => state === "active" || state === "paused")
          .map(({ purpose }) => purpose),
      );
      const checkIns = purposes.find(({ purpose }) => purpose === "check_ins");
      // The server takes answers only from the phone that was given the yes, and none during a pause.
      const asks = checkIns?.state === "active" && checkIns.this_device;
      const now = new Date();
      const from = ownerDayPlus(now, -READ_DAYS);
      const to = ownerDayPlus(now, 0);
      const [measured, check_ins, questions, chosen] = await Promise.all([
        readSummaries(native, stored, from, to),
        stored.has("check_ins")
          ? readCheckIns(native, from, to)
          : Promise.resolve(undefined),
        stored.has("check_ins")
          ? readQuestions(native)
          : Promise.resolve(undefined),
        asks ? plugin.questions() : Promise.resolve(undefined),
      ]);
      return {
        measured,
        check_ins,
        questions,
        recording: asks || (checkIns?.state === "paused" ? false : undefined),
        hours: chosen && askedHours(chosen),
      };
    },
    // The plugin makes the key and keeps the answer sealed until the server has it: waiting counts as saved.
    record: ({ instrument, instrument_version, day, slot, answers }) =>
      plugin.recordCheckIn({
        instrument,
        version: instrument_version,
        day,
        slot: slot ?? undefined,
        answers: { ...answers },
      }),
    remove: (day) => plugin.deleteCheckIns({ day }),
    skipped: (moment) => {
      plugin
        .questionAnswered({ ...moment, skipped: true })
        .catch(() => undefined);
    },
  };
}

/** The two ways to health on the phone: the plugin for every change, and the server's reads. One object for the app's life. */
export type PhoneHealth = {
  plugin: SidekickHealthPlugin;
  native: HealthRequest;
};

export function useHealthHost(
  phone: PhoneHealth | undefined,
  refreshKey: number,
  openSetup: () => void,
): {
  host: HealthHost;
  /** Whether the settings have a row for it: also where this phone lacks the right, and the screen says what to do. */
  offered: boolean;
  changed: () => void;
} {
  const [on, setOn] = useState(false);
  const [refused, setRefused] = useState(false);
  // A new number makes a new reader, and every view of health reads again.
  const [tick, setTick] = useState(0);
  const [asked, setAsked] = useState(0);
  /** Something changed in the setup: what is on is looked up again, without another read of Health Connect. */
  const changed = useCallback(() => {
    setTick((n) => n + 1);
    setAsked((n) => n + 1);
  }, []);
  useEffect(() => {
    if (!phone) return;
    const { plugin } = phone;
    let live = true;
    void (async () => {
      try {
        const { feature } = await plugin.status();
        if (live) setOn(feature === "on");
      } catch {
        // What the phone knew stands.
      }
    })();
    return () => {
      live = false;
    };
  }, [phone, asked]);
  useEffect(() => {
    if (!phone) return;
    const { plugin, native } = phone;
    let live = true;
    void (async () => {
      const status = await plugin.refresh().catch(() => undefined);
      if (!live) return;
      if (status) {
        setOn(status.feature === "on");
        setTick((n) => n + 1);
      }
      if (status?.feature === "on") return setRefused(false);
      // Off, unheard of, or not for this phone: only the last is the owner's to do something about.
      const refusal = await readConsents(native).then(
        () => false,
        (error: unknown) => lacksRight(error),
      );
      if (live) setRefused(refusal);
    })();
    return () => {
      live = false;
    };
  }, [phone, refreshKey]);
  const host = useMemo<HealthHost>(() => {
    void tick;
    return on && phone
      ? { api: createPhoneHealth(phone.native, phone.plugin), openSetup }
      : null;
  }, [on, phone, openSetup, tick]);
  return { host, offered: host !== null || refused, changed };
}
