/**
 * A simulated phone with health (ADR-018): the plugin SidekickHealth and the server's GET routes over one state, for the
 * gallery and the view tests. It is not Health Connect and not the server: it answers as their contracts say.
 */
import {
  MEASURED,
  type HealthRead,
} from "../../src/features/start-app/health/model";
import {
  HEALTH_QUESTION_HOURS,
  type HealthCategory,
  type HealthPurpose,
  type HealthQuestions,
  type HealthStatus,
  type HealthStorage,
  type SidekickHealthPlugin,
} from "../../src/mobile/health-native";
import type {
  HealthConsent,
  HealthTexts,
  HeldHealth,
} from "../../src/mobile/health-server";
import type {
  NativeRequest,
  NativeResponse,
} from "../../src/mobile/sidekick-native";
import { questions } from "./health-fixtures";

export type HealthPhone = {
  /** False: the server has the health features off. */
  on?: boolean;
  read?: HealthRead;
  /** What the owner has said yes to. */
  consents?: Partial<Record<HealthPurpose, HealthConsent["state"]>>;
  availability?: HealthStatus["availability"];
  /** What Android says no to, now or when it is asked. */
  denied?: HealthCategory[];
  noData?: HealthCategory[];
  deleting?: HealthPurpose[];
  asking?: Partial<HealthQuestions>;
  held?: HeldHealth;
  /** The server gives no answer. */
  offline?: boolean;
  /** The phone has already heard from the server that health is on. */
  known?: boolean;
  /** The server has health, but the phone's pairing does not hold the right to it (403). */
  forbidden?: boolean;
  /** Days and answers that wait to be sent. */
  waiting?: number;
};

const both = (sv: string, en: string) => ({ sv, en });
export const healthTexts: HealthTexts = {
  intended_purpose: both(
    "De här funktionerna är till för att du ska kunna reflektera och planera. De är inte avsedda att diagnostisera, förebygga, övervaka eller behandla något tillstånd.",
    "These features support personal reflection and planning. They are not intended to diagnose, prevent, monitor or treat any condition.",
  ),
  measured: [
    both(
      "Det som sparas är ett tal per kategori och dag, vilken app det kommer från och när det lästes. Inga klockslag, sömnstadier, rutter eller anteckningar.",
      "What is stored is one number per category and day, which app it came from and when it was read. No times of day, sleep stages, routes or notes.",
    ),
    both(
      "Det sparas på din egen server, i samma databas och säkerhetskopior som allt annat, i 365 dagar.",
      "It is stored on your own server, in the same database and backups as everything else, for 365 days.",
    ),
    both(
      "Om du drar tillbaka ditt ja eller raderar försvinner det ur databasen, men inte ur säkerhetskopior som redan tagits. Efter en återläsning används inget förrän du har svarat.",
      "If you withdraw or delete, it leaves the database, but not backups already taken. After a restore nothing is used until you have answered.",
    ),
    both(
      "Inget ändras automatiskt utifrån det.",
      "Nothing is changed automatically because of it.",
    ),
  ],
  check_ins: [
    both(
      "Det som sparas är ett tal per fråga och datumet, för varje incheckning.",
      "What is stored is one number per question and the date, for each check-in.",
    ),
    both(
      "Det sparas bara på din egen server, i samma databas och säkerhetskopior som allt annat.",
      "It is stored only on your own server, in the same database and backups as everything else.",
    ),
    both(
      "Det är en självskattning med egna frågor, inte ett test och ingen diagnos.",
      "It is a self-rating with its own questions, not a test and not a diagnosis.",
    ),
  ],
  claude_measured: both(
    "När det här är på kan Claude läsa dina dagsvärden (sömn, rörelse, puls) när du ber om det. Det Claude läser skickas till Anthropic som allt annat du berättar för Claude, och Claudes egen samtalshistorik kan spara det som sägs.",
    "When this is on, Claude can read your daily values (sleep, movement, heart) when you ask for it. What Claude reads is sent to Anthropic like anything else you tell Claude, and Claude's own chat history may keep what is said.",
  ),
  claude_own_answers: both(
    "När det här är på kan Claude läsa sammanfattningen av dina svar när du ber om det. Det Claude läser skickas till Anthropic som allt annat du berättar för Claude.",
    "When this is on, Claude can read the summary of your answers when you ask for it. What Claude reads is sent to Anthropic like anything else you tell Claude.",
  ),
};

/** Everything the owner can say yes to, said yes to. */
export const allOn = Object.fromEntries(
  [...MEASURED, "check_ins", "claude_measured", "claude_own_answers"].map(
    (purpose) => [purpose, "active"],
  ),
) as NonNullable<HealthPhone["consents"]>;

/** The hours of a phone that has just turned the questions on. */
export const askingNow: HealthQuestions["questions"] = (
  ["morning", "evening"] as const
).map((slot) => ({
  slot,
  instrument: slot,
  version: 1,
  from: HEALTH_QUESTION_HOURS[slot].from,
  until: HEALTH_QUESTION_HOURS[slot].until,
  everyDays: 1,
  text: questions.find((item) => item.slot === slot)!.text,
}));

export function createHealthPhone(phone: HealthPhone) {
  const consents = new Map(
    Object.entries(phone.consents ?? {}) as [
      HealthPurpose,
      HealthConsent["state"],
    ][],
  );
  const reading = new Set(
    MEASURED.filter((category) => (consents.get(category) ?? "off") !== "off"),
  );
  let checkIns = [...(phone.read?.check_ins ?? [])];
  let measured = [...(phone.read?.measured ?? [])];
  let held = phone.held ?? null;
  let asking: HealthQuestions = {
    questions: consents.get("check_ins") === "active" ? askingNow : [],
    mode: "all",
    notificationsAllowed: true,
    ...phone.asking,
  };
  const deleting = [...(phone.deleting ?? [])];
  /** The changes the page made, by method and argument. */
  const writes: [string, unknown?][] = [];

  const storageOf = (purpose: HealthPurpose): HealthStorage =>
    deleting.includes(purpose)
      ? "deleting"
      : (
          {
            active: "on",
            paused: "paused",
            outdated: "off",
            off: "off",
          } as const
        )[consents.get(purpose) ?? "off"];
  // Off until the server has been asked and has answered, as on the phone. `known`: it was asked before the test began.
  let asked = phone.known ?? false;
  const status = (): HealthStatus => ({
    feature: asked && phone.on !== false && !phone.forbidden ? "on" : "off",
    availability: phone.availability ?? "available",
    paired: true,
    categories: MEASURED.map((category) => {
      const latest = measured.find((row) => row.category === category);
      return {
        category,
        reading: reading.has(category),
        storage: storageOf(category),
        state: !reading.has(category)
          ? "off"
          : phone.denied?.includes(category)
            ? "not_allowed"
            : phone.noData?.includes(category)
              ? "no_data"
              : "ready",
        latest: latest && {
          day: latest.day,
          value: latest.value,
          basis: latest.basis as "total",
          source: latest.source,
          complete: true,
          readAt: latest.read_at,
        },
      };
    }),
    checkIns: { storage: storageOf("check_ins") },
    deleting: [...deleting],
    waiting: phone.waiting ?? 0,
    held: held !== null,
  });
  const erase = (purpose: HealthPurpose) => {
    if (purpose === "check_ins") checkIns = [];
    else measured = measured.filter((row) => row.category !== purpose);
  };
  const after = <T>(answer: () => T, ...write: [string, unknown?]) => {
    writes.push(write);
    return Promise.resolve(answer());
  };
  const plugin: SidekickHealthPlugin = {
    status: () => Promise.resolve(status()),
    refresh: () => {
      if (!phone.offline) asked = true;
      return Promise.resolve(status());
    },
    setReading: (options) => {
      for (const category of options.categories)
        if (options.on) reading.add(category);
        else reading.delete(category);
      return after(status, "setReading", options);
    },
    allow: (options) => {
      consents.set(options.purpose, "active");
      return after(status, "allow", options);
    },
    pause: (options) => {
      consents.set(options.purpose, options.paused ? "paused" : "active");
      return after(status, "pause", options);
    },
    withdraw: (options) => {
      consents.delete(options.purpose);
      reading.delete(options.purpose as HealthCategory);
      erase(options.purpose);
      return after(status, "withdraw", options);
    },
    deleteData: (options) => {
      erase(options.category);
      return after(status, "deleteData", options);
    },
    recordCheckIn: (options) => {
      const { instrument, version, day, slot = null, answers } = options;
      const same = (row: (typeof checkIns)[number]) =>
        row.instrument === instrument && row.day === day && row.slot === slot;
      const before = checkIns.find(same);
      checkIns = [
        ...checkIns.filter((row) => !same(row)),
        {
          instrument,
          instrument_version: version,
          day,
          slot,
          // Answer by answer, as the server: what was not sent stays.
          answers: { ...before?.answers, ...answers },
        },
      ];
      return after(() => ({ sent: true }), "recordCheckIn", options);
    },
    deleteCheckIns: (options) => {
      checkIns = checkIns.filter((row) => row.day !== options.day);
      return after(() => undefined, "deleteCheckIns", options);
    },
    questions: () => Promise.resolve(asking),
    setQuestions: (options) => {
      asking = { ...asking, questions: options.questions };
      return after(() => asking, "setQuestions", options);
    },
    questionAnswered: (options) =>
      after(() => undefined, "questionAnswered", options),
    resumeQuestions: () => {
      asking = { ...asking, mode: "all" };
      return after(() => asking, "resumeQuestions");
    },
    answerHeld: (options) => {
      settle(options.answer);
      return after(status, "answerHeld", options);
    },
    openSettings: () => after(() => ({ opened: true }), "openSettings"),
  };

  const settle = (choice: "keep" | "delete") => {
    if (choice === "delete") {
      consents.clear();
      measured = [];
      checkIns = [];
    }
    consents.delete("claude_measured");
    consents.delete("claude_own_answers");
    held = null;
  };
  const answer = (path: string): unknown => {
    if (path === "consents")
      return {
        consent_version: 3,
        purposes: Object.keys(allOn).map((purpose) => ({
          purpose,
          state: consents.get(purpose as HealthPurpose) ?? "off",
          this_device: true,
        })),
        texts: healthTexts,
        held,
      };
    if (path === "questions") return { questions };
    if (path === "check-ins") return { check_ins: checkIns };
    return {
      rows: measured.filter((row) => `summaries/${row.category}` === path),
    };
  };
  const request = ({ path }: NativeRequest) => {
    if (phone.offline) return Promise.reject(new Error("network"));
    if (phone.on === false)
      return Promise.resolve<NativeResponse>({ status: 404, body: {} });
    if (phone.forbidden)
      return Promise.resolve<NativeResponse>({
        status: 403,
        body: { code: "forbidden", reason: "capability_missing" },
      });
    const route = path.replace("/companion/v1/health/", "");
    return Promise.resolve({ status: 200, body: answer(route) });
  };
  return { plugin, request, writes };
}
