import { agendaLabelsSv } from "../agenda/agenda-labels";
import { workSv } from "../shared/labels";
import { some } from "./triage-count";
import type { Doubt } from "./triage-model";
import type {
  FinalVerdict,
  TriageChapter,
  TriageProposal,
  TriageRow,
  Verdict,
} from "./triage-transport";

type Flag = TriageRow["signals"][number]["flag"];
type Blocked = NonNullable<TriageRow["blocked"]>;
type SourceKind = TriageProposal["sources"][number]["kind"];

/**
 * Words of the triage review (triage-room.tsx). Swedish comes first and is the default; the English key set must stay
 * identical to it (triage-labels test). What Claude wrote is data and never stands here.
 */
export const triageSv = {
  dateLocale: "sv-SE",
  appName: "Sidekick",
  title: "Granskning",
  /** Who wrote the words beside it. */
  claude: "Claude",
  progress: (done: number, total: number) => `${done} av ${total} avgjorda`,
  chapters: "Kapitel",
  chapter: {
    check_yourself: "Kontrollera själv",
    already_answered: "Redan besvarade",
    replaced: "Ersatta",
    moment_passed: "Tiden har gått",
    quiet: "Har tystnat",
    someone_else: "Någon annans",
    no_longer_relevant: "Inte aktuella längre",
    stays: "Blir kvar",
  } satisfies Record<TriageChapter, string>,
  /** What the chapter's rows have in common, one line under its name. */
  chapterAbout: {
    check_yourself: "Claude är osäker. Läs varje rad innan du bestämmer.",
    already_answered: "Claude hittade ett svar eller en bekräftelse.",
    replaced: "En annan uppgift täcker samma sak.",
    moment_passed: "Datumet eller tillfället är förbi.",
    quiet: "Inget har hänt på länge.",
    someone_else: "Någon annan verkar ha tagit över.",
    no_longer_relevant: "Förutsättningarna har ändrats.",
    stays: "Claude föreslår att de ligger kvar.",
  } satisfies Record<TriageChapter, string>,
  part: (part: number, parts: number) => `del ${part} av ${parts}`,
  left: (n: number) => `${n} kvar`,
  allDecided: "Klart",
  /** What stands in a chapter where only rows that cannot be decided are left. */
  stuck: (n: number) => some(n, "ändrad", "ändrade"),
  rows: "Uppgifter",
  emptyChapter: "Inga uppgifter här",
  verdict: {
    done: "Klar",
    drop: "Stryk",
    let_go: "Släpp",
    merge: "Slå ihop",
    keep: "Behåll",
    waiting: "Väntar",
    question: "Fråga till dig",
  } satisfies Record<Verdict, string>,
  into: (title: string) => `med ”${title}”`,
  waitingFor: (name: string) => `på ${name}`,
  until: (day: string) => `följ upp ${day}`,
  noTitle: "Uppgiften finns inte längre",
  noProposal: "Claude har inte bedömt uppgiften",
  /** The risk signals, as the row says them after its project. */
  flag: {
    let_go: "Släpps utan att vara gjord",
    reversed_to_close: "Claude ville först behålla den",
    merge_target_closing: "Uppgiften den slås ihop med avslutas också",
    says_still_open: "Källan tyder på att den är öppen",
    instruction_like_text: "Texten försöker styra Claude",
    verdict_changed: "Claude har ändrat sig",
    no_source: "Ingen källa",
    high_priority: "Hög prioritet",
    on_priority_board: "Står på Prioriteringar",
    future_date: "Har ett datum framåt",
    doubt: "Tidigare tveksam",
    earlier_open: "Bedömdes som öppen förra gången",
    judged_once: "Claude har bara bedömt den en gång",
  } satisfies Record<Flag, string>,
  doubt: {
    no_direct_evidence: "Inget direkt belägg",
    conflicting_evidence: "Källorna säger emot varandra",
    inferred_from_silence: "Slutsats av att inget hörts",
    old_evidence: "Gammalt belägg",
    identity_unclear: "Oklart vem det gäller",
    other: "Annan tvekan",
  } satisfies Record<Doubt, string>,
  // The opened row
  reasoning: "Vad Claude hittade",
  evidenceFrom: (day: string) => `Underlag från ${day}`,
  sources: "Källor",
  sourceKind: {
    mail: "Mejl",
    calendar: "Kalender",
    chat: "Chatt",
    web: "Webb",
    api: "Tjänst",
    share: "Delat",
    sidekick: "Sidekick",
  } satisfies Record<SourceKind, string>,
  sourceClosed: "Länken kunde inte öppnas.",
  linkOutside: "Adressen går inte att öppna härifrån",
  think: "Att tänka på",
  nextStep: "Nästa steg",
  person: "Gäller",
  score: (n: number) => `Riskpoäng ${n}`,
  yourTask: "Din uppgift",
  noNote: "Ingen beskrivning och inga steg.",
  steps: "Steg",
  stepDone: "klart",
  due: (day: string) => `Förfaller ${day}`,
  repeats: "Återkommande",
  openTask: "Öppna uppgiften",
  detailFailed: "Uppgiftens text kunde inte hämtas",
  passes: "Claudes bedömningar",
  pass: (n: number) => `Pass ${n}`,
  stillOpen: "tyder på öppen",
  // Decisions
  decisions: "Ditt beslut",
  approve: "Godkänn",
  approveAs: (verdict: string) => `Godkänn: ${verdict}`,
  reject: "Avslå",
  rejectMeans: "Avslår du lämnas uppgiften som den är.",
  change: "Ändra",
  changeTo: "Ändra till",
  saving: "Sparar…",
  undo: workSv.agendaUndo,
  final: {
    done: "Klar",
    drop: "Stryk",
    let_go: "Släpp",
    merge: "Slå ihop",
    keep: "Behåll",
    waiting: "Väntar",
    move: "Flytta",
  } satisfies Record<FinalVerdict, string>,
  /** What each choice does to the Task. */
  finalMeans: {
    done: "Uppgiften blir klar",
    drop: "Behövs inte, arkiveras",
    let_go: "Du väljer bort den, arkiveras",
    merge: "En dubblett, arkiveras",
    keep: "Ligger kvar som den är",
    waiting: "Du väntar på någon",
    move: "Får en ny dag",
  } satisfies Record<FinalVerdict, string>,
  repeatingDone: "Återkommande, markera den i Arbete",
  /** The outcome of a decided row. */
  outcome: {
    done: "Klar",
    drop: "Struken",
    let_go: "Släppt",
    merge: "Ihopslagen",
    keep: "Behållen",
    waiting: "Väntar",
    move: "Flyttad",
  } satisfies Record<FinalVerdict, string>,
  rejected: "Avslagen",
  yourChoice: "Ditt val",
  mergeInto: "Slå ihop med",
  mergeNone: "Ingen uppgift vald",
  mergeProposed: "Claudes förslag",
  mergeMeans: (title: string) =>
    `Bara ”${title}” arkiveras. Inget flyttas över: beskrivning och steg följer inte med.`,
  mergeSelf: "Den här uppgiften",
  searchTasks: "Sök bland dina uppgifter",
  noMatches: (query: string) => `Ingen uppgift matchar ”${query}”.`,
  waitingOn: "Vem väntar du på?",
  waitingNone: "Ingen vald",
  followUp: "Följ upp",
  setWaiting: "Sätt som väntar",
  moveTo: "Flytta till",
  tomorrow: agendaLabelsSv.triageTomorrow,
  nextWeek: agendaLabelsSv.triageNextWeek,
  clearDate: "Inget datum",
  moveDay: "Annan dag",
  pick: "Välj",
  pickOther: "Byt",
  back: "Tillbaka",
  closeSearch: "Stäng sökningen",
  /** Why a row cannot be decided, or not approved. */
  blocked: {
    run_not_ready: "Granskningen är inte öppen för beslut.",
    stale:
      "Uppgiften har ändrats sedan Claude läste den, så förslaget gäller inte längre.",
    unavailable: "Uppgiften är redan klar, arkiverad eller borttagen.",
    question: "Claude kunde inte avgöra det här. Välj själv.",
    repeating:
      "Uppgiften är återkommande och kan inte markeras som klar här. Välj något annat.",
    merge_unavailable:
      "Uppgiften den skulle slås ihop med går inte att använda. Välj en annan eller något annat.",
  } satisfies Record<Blocked, string>,
  staleShort: "Ändrad, går inte att avgöra",
  askAgain: "Be Claude titta igen",
  askAgainText: (title: string) => `Titta på uppgiften ”${title}” igen`,
  asked: "Skickat till Claude",
  // Announcements and receipts
  saved: (what: string, title: string) => `${what}: ${title}`,
  next: (title: string) => `Nästa: ${title}`,
  undone: (title: string) => `Ångrat: ${title}`,
  nothingToUndo: "Inget att ångra",
  readFirst: "Läs raden först och bestäm sedan",
  wait: "Vänta tills beslutet är sparat",
  alreadyDecided: "Raden är redan avgjord",
  approveNot: "Det går inte att godkänna. Välj själv vad som ska hända.",
  noSource: "Raden har ingen källa att öppna",
  // Newer text
  newer: "Raden har ändrats sedan du läste den.",
  showNewer: "Visa det nya",
  newerFirst: "Raden har ändrats. Läs det nya innan du bestämmer.",
  // Failures
  lost: "Ingen kontakt med Sidekick",
  lostText: "Inget sparas förrän kontakten är tillbaka.",
  lostUnsure:
    "Det är osäkert om ditt senaste beslut sparades. Raden läses om när kontakten är tillbaka.",
  retry: "Försök igen",
  retrying: "Försöker…",
  notArrived: (title: string) => `Beslutet sparades inte: ${title}`,
  notUndone: (title: string) => `Det gick inte att ångra: ${title}`,
  changedSince: "Raden har ändrats och är omläst. Inget sparades.",
  mergeGone: "Den uppgiften går inte att slå ihop med. Inget sparades.",
  undoChanged:
    "Uppgiften har ändrats efter beslutet, så det går inte att ångra här.",
  closedNow: "Granskningen är inte längre öppen. Inget sparades.",
  forbidden: "Sidekick-anslutningen får inte ändra uppgifter.",
  noTicket: "Beslutet gick inte att spara härifrån. Inget ändrades.",
  failed: "Det gick inte att spara. Inget ändrades.",
  readOnly: "Här kan du läsa. Beslut kan inte sparas i den här appen.",
  // The run
  none: "Ingen granskning ännu",
  noneHint:
    "Claude går igenom dina öppna uppgifter, letar i det du har kopplat till Claude och föreslår vad som kan avslutas. Du bestämmer.",
  noneAsk: "Gå igenom mina öppna uppgifter och föreslå vilka som kan avslutas",
  investigating: "Claude går igenom dina uppgifter",
  investigated: (done: number, total: number) =>
    `${done} av ${total} genomgångna`,
  investigatingHint:
    "Vyn uppdateras av sig själv. Har Claude stannat kan du be om fortsättningen.",
  continueAsk: "Fortsätt granskningen av mina uppgifter",
  /** `n`: the tasks not investigated yet, which the review then leaves out. */
  finishEarly: (n: number) =>
    n === 0
      ? "Börja granska nu"
      : `Börja granska nu (${some(n, "inte genomgången", "inte genomgångna")})`,
  finishEarlyHint:
    "Claude slutar leta. De som inte är genomgångna är inte med och rörs inte.",
  cancelRun: "Avbryt granskningen",
  close: "Avsluta granskningen",
  closeAsk: (n: number) =>
    n === 1
      ? "En uppgift är inte avgjord och lämnas som den är. Avsluta ändå?"
      : `${n} uppgifter är inte avgjorda och lämnas som de är. Avsluta ändå?`,
  cancelAsk: "Avbryta granskningen? Dina uppgifter ändras inte.",
  no: "Fortsätt",
  ending: "Avslutar…",
  finishFailed: "Det gick inte att ändra granskningen. Försök igen.",
  notInvestigated: (n: number) =>
    `${some(n, "uppgift", "uppgifter")} hann inte bedömas och är inte med.`,
  chapterDone: "Kapitlet är klart",
  chapterStuck: (n: number) =>
    `${some(n, "rad", "rader")} går inte att avgöra. Raden säger varför.`,
  goTo: (chapter: string, n: number) => `Nästa: ${chapter} (${n})`,
  everythingDone: "Allt är avgjort",
  closed: "Granskningen är avslutad",
  cancelled: "Granskningen avbröts",
  expired: "Granskningen har gått ut",
  endedHint: "Det som inte avgjordes är oförändrat.",
  erased: "Texten är raderad",
  erasedHint:
    "Claudes resonemang och källor raderas en tid efter att en granskning avslutats. Dina uppgifter finns kvar.",
  summary: (approved: number, changed: number, rejected: number) =>
    `${approved} godkända, ${changed} ändrade, ${rejected} avslagna`,
  readDecisions: "Se besluten",
  newAsk: "Gör en ny granskning av mina uppgifter",
  // The card and Work's row
  open: "Öppna granskningen",
  cardCheck: (n: number) => `${n} att kontrollera själv`,
  workRow: (n: number) => `Granska Claudes förslag (${n})`,
  /** The keyboard help. */
  keys: {
    next: "Nästa rad",
    previous: "Föregående rad",
    open: "Öppna eller stäng raden",
    source: "Öppna källan",
    approve: "Godkänn",
    reject: "Avslå",
    change: "Ändra: visa valen 1–7",
    done: "Ändra till Klar",
    drop: "Ändra till Stryk",
    let_go: "Ändra till Släpp",
    merge: "Slå ihop med en annan",
    keep: "Ändra till Behåll",
    waiting: "Sätt som väntar",
    move: "Flytta till en annan dag",
    undo: "Ångra",
    previousChapter: "Föregående kapitel",
    nextChapter: "Nästa kapitel",
    close: "Stäng raden",
  },
};
