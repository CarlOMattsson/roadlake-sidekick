/**
 * What the page reads of health from the server itself, with GET on /companion/v1/health/ (ADR-018). Every change goes
 * through the health plugin (health-native.ts), which holds the consent ids, the queue and what the phone has seen.
 * Values stay in memory: nothing here is cached, kept or logged.
 */
import { HostToolError } from "@/features/mcp-apps/bridge";
import {
  MEASURED,
  type CheckIn,
  type HealthQuestion,
  type HealthSummary,
  type Localized,
} from "@/features/start-app/health/model";
import type { HealthPurpose, HealthStorageCategory } from "./health-native";
import type { NativeRequest, SidekickNativePlugin } from "./sidekick-native";

const BASE = "/companion/v1/health";
export type HealthRequest = Pick<SidekickNativePlugin, "request">;

/** One purpose the owner may have said yes to. `outdated`: to an earlier text, so it counts as off. */
export type HealthConsent = {
  purpose: HealthPurpose;
  state: "off" | "active" | "paused" | "outdated";
  this_device: boolean;
};

/** What the owner reads before a yes, shown as the server wrote it. */
export type HealthTexts = {
  intended_purpose: Localized;
  measured: Localized[];
  check_ins: Localized[];
  claude_measured: Localized;
  claude_own_answers: Localized;
};

/** Data that came back with a restore and waits for the owner's answer. */
export type HeldHealth = {
  newest_day: string | null;
  categories: HealthStorageCategory[];
  rows: number;
  claude: HealthPurpose[];
};

export type HealthConsents = {
  consent_version: number;
  purposes: HealthConsent[];
  texts: HealthTexts;
  held: HeldHealth | null;
};

async function get<T>(
  native: HealthRequest,
  path: string,
  query?: NativeRequest["query"],
): Promise<T> {
  const { status, body } = await native.request({
    method: "GET",
    path: `${BASE}/${path}`,
    query,
  });
  if (status >= 200 && status < 300) return body as T;
  const refusal = (body ?? {}) as { code?: string; reason?: string };
  throw new HostToolError(
    status === 403 ? FORBIDDEN : refusal.code,
    refusal.reason,
  );
}

const FORBIDDEN = "forbidden";
/** This phone's pairing does not hold the right to health data, though the server has it. */
export const lacksRight = (error: unknown) =>
  error instanceof HostToolError && error.code === FORBIDDEN;

export const readConsents = (native: HealthRequest) =>
  get<HealthConsents>(native, "consents");

export const readQuestions = (native: HealthRequest) =>
  get<{ questions: HealthQuestion[] }>(native, "questions").then(
    ({ questions }) => questions,
  );

export const readCheckIns = (native: HealthRequest, from: string, to: string) =>
  get<{ check_ins: CheckIn[] }>(native, "check-ins", { from, to }).then(
    ({ check_ins }) => check_ins,
  );

/** The days of every measured category the owner stores. */
export async function readSummaries(
  native: HealthRequest,
  stored: ReadonlySet<HealthPurpose>,
  from: string,
  to: string,
): Promise<HealthSummary[]> {
  const pages = await Promise.all(
    MEASURED.filter((category) => stored.has(category)).map((category) =>
      get<{ rows: Omit<HealthSummary, "category">[] }>(
        native,
        `summaries/${category}`,
        { from, to },
      ).then(({ rows }) => rows.map((row) => ({ ...row, category }))),
    ),
  );
  return pages.flat();
}
