import type { ConnectionRecord } from "./transport";

type Kind = ConnectionRecord["kind"];

/**
 * The texts of the Connections view (connections-view.tsx): what reaches Sidekick besides the Claude connector, and
 * revoking one. Swedish first. A sentence ends with a full stop, a button and a meta part without one. The commands named
 * in `connectionsRefused` are the server's real ones (docs/reference/cli.md).
 */
export type ConnectionsLabels = {
  connectionsTitle: string;
  /** The kind of a connection in plain words. */
  connectionKinds: Record<Kind, string>;
  /** A paired device that is a watch, see `isWatch`. */
  watchKind: string;
  /**
   * The kind's place in the meta line of the connection this very app is using (`current`): "Den här telefonen", "Den här
   * klockan", "Den här anslutningen".
   */
  thisPhone: string;
  thisWatch: string;
  thisConnection: string;
  /**
   * In place of Återkalla on this very phone: the server never lets a device revoke itself, so it says in which order a
   * switch to a new phone goes, and `switchPhone` opens the screen that shows what has arrived and disconnects this one.
   */
  thisPhoneNote: string;
  switchPhone: string;
  /** First in the question when the owner revokes the connection this very app is using: it cuts the app off. */
  revokeSelfDetail: string;
  /** The view's first line: how many are active and how many have ended. */
  connectionsMeta: (active: number, ended: number) => string;
  connectionsEmpty: string;
  connectionsEmptyHint: string;
  /** Only ended connections are left. */
  noneActive: string;
  usedWhen: (when: string) => string;
  neverUsed: string;
  /** The row's own line under the meta line: until when the access holds ("Gäller till 2 okt 2027"). */
  validUntil: (date: string) => string;
  /** The same line for a credential without an end date: it holds until it is revoked. */
  validUntilRevoked: string;
  expiredOn: (date: string) => string;
  revokedWhen: (when: string) => string;
  /** The toggle of a row's permissions: its count. */
  capabilitiesCount: (count: number) => string;
  /** Its accessible name: the visible words first, then the connection. */
  capabilitiesLabel: (count: number, title: string) => string;
  /** The fold of the revoked and expired ones: "Avslutade (3)". */
  endedFold: (count: number) => string;
  revoke: string;
  revokeLabel: (title: string) => string;
  revoking: string;
  revokeQuestion: (title: string) => string;
  /** What revoking does to this kind: access ends at once, how to get it back, and that it cannot be undone. */
  revokeDetail: Record<Kind, string>;
  revokeWatchDetail: string;
  /**
   * After the kind's sentence: revoking touches access alone, not what is on the server nor Sidekick's memory. A paired
   * device adds that what still waits in its outbox does not arrive.
   */
  revokeScope: string;
  /** What still waits on the device being revoked (named) does not reach the server. Said for a watch. */
  revokeDeviceQueue: (title: string) => string;
  /**
   * A phone's question tells its two cases apart, each led by its own words. Switching phones: let what waits on the
   * old one go first; `pairFirst` when this connection is not a phone, so the new phone may not be paired yet.
   */
  revokeSwitchLead: string;
  revokeSwitch: (title: string, pairFirst: boolean) => string;
  /** A lost phone: revoke now, what never left it does not arrive, and what becomes of its encrypted drafts. */
  revokeLostLead: string;
  revokeLost: (title: string) => string;
  revokeYes: string;
  revokeNo: string;
  /** The receipt after a revoke, naming the connection ("Åtkomsten för Pixel 8 är återkallad"). */
  revokedReceipt: (title: string) => string;
  revokeForbidden: string;
  /** A phone is not revoked from itself: the server refuses with the reason `own_device`. */
  revokeOwnDevice: string;
  revokeGone: string;
  revokeFailed: string;
  /** The one calm sentence when this connection may not read the list. */
  connectionsRefused: string;
  connectionsTruncated: string;
  /** The last line of the view: the one connection this list never shows. */
  connectorNote: string;
  /** A capability's area ("tasks" of `companion:tasks:read`) in a word. An unknown area shows the capability as it is. */
  capabilityAreas: Record<string, string>;
  /** What a capability allows in its area ("read" of `tasks:read`). An unknown one shows as it is. */
  capabilityVerbs: Record<string, string>;
};

const CAPABILITY_AREAS_EN: Record<string, string> = {
  tasks: "Tasks",
  today: "Today's tasks",
  projects: "Projects",
  work: "Work",
  contacts: "Contacts",
  journal: "Journal",
  shopping: "Shopping",
  start: "Start",
  suggestions: "Suggestions",
  automation: "Automations",
  ai: "AI steps",
  push: "Notifications",
  license: "License",
};

const CAPABILITY_AREAS_SV: Record<string, string> = {
  tasks: "Uppgifter",
  today: "Dagens uppgifter",
  projects: "Projekt",
  work: "Arbete",
  contacts: "Kontakter",
  journal: "Dagbok",
  shopping: "Inköp",
  start: "Start",
  suggestions: "Förslag",
  automation: "Automationer",
  ai: "AI-steg",
  push: "Notiser",
  license: "Licens",
};

export const connectionsEn: ConnectionsLabels = {
  connectionsTitle: "Connections",
  connectionKinds: {
    companion_device: "Phone",
    personal_token: "Personal token",
    webhook_token: "Webhook",
    browser: "Browser",
  },
  watchKind: "Watch",
  thisPhone: "This phone",
  thisWatch: "This watch",
  thisConnection: "This connection",
  thisPhoneNote:
    "Switching phones? Pair the new one first. Then see that everything here has arrived before you disconnect.",
  switchPhone: "Switch phones",
  revokeSelfDetail:
    "This is the connection you are using now. Sidekick stops answering here at once.",
  connectionsMeta: (active, ended) =>
    `${active === 0 ? "None active" : `${active} active`}${ended > 0 ? ` · ${ended} ended` : ""}`,
  connectionsEmpty: "No other connections.",
  connectionsEmptyHint:
    "Phones, browsers, personal tokens and webhooks that reach Sidekick show up here.",
  noneActive: "No connection is active right now.",
  usedWhen: (when) => `used ${when}`,
  neverUsed: "never used",
  validUntil: (date) => `Valid until ${date}`,
  validUntilRevoked: "Valid until it is revoked",
  expiredOn: (date) => `expired ${date}`,
  revokedWhen: (when) => `revoked ${when}`,
  capabilitiesCount: (count) =>
    count === 1 ? "1 permission" : `${count} permissions`,
  capabilitiesLabel: (count, title) =>
    `${count === 1 ? "1 permission" : `${count} permissions`} for ${title}`,
  endedFold: (count) => `Ended (${count})`,
  revoke: "Revoke",
  revokeLabel: (title) => `Revoke ${title}`,
  revoking: "Revoking…",
  revokeQuestion: (title) => `Revoke access for ${title}?`,
  revokeDetail: {
    companion_device:
      "The phone loses access to Sidekick at once. To connect again you have to pair it again. This can’t be undone.",
    personal_token:
      "The token loses access to Sidekick at once. To connect again you have to create a new token. This can’t be undone.",
    webhook_token:
      "The webhook loses access to Sidekick at once. To connect again you have to create a new token. This can’t be undone.",
    browser:
      "The browser is signed out of Sidekick at once. To sign in again you need a new code from the server. This can’t be undone.",
  },
  revokeWatchDetail:
    "The watch loses access to Sidekick at once. To connect again you have to pair it again. This can’t be undone.",
  revokeScope:
    "Only access is affected. What is already on the server and Sidekick’s memory don’t change.",
  revokeDeviceQueue: (title) =>
    `Changes still waiting on ${title} won’t reach the server.`,
  revokeSwitchLead: "Switching phones?",
  revokeSwitch: (title, pairFirst) =>
    `${pairFirst ? "Pair the new phone first. " : ""}What waits on ${title} can’t be seen from here. Open Settings and Switch phones there: it says when everything has arrived.`,
  revokeLostLead: "Lost the phone?",
  revokeLost: (title) =>
    `Revoke now. Changes that are only on ${title} won’t reach the server. The drafts there are encrypted and are erased with their keys the next time the phone reaches the server.`,
  revokeYes: "Revoke",
  revokeNo: "Cancel",
  revokedReceipt: (title) => `Access for ${title} is revoked`,
  revokeForbidden: "This connection may not revoke other connections.",
  revokeOwnDevice:
    "A phone can’t revoke itself. Revoke it from another device, or disconnect it in its own settings.",
  revokeGone: "That connection no longer exists. Refreshing the list.",
  revokeFailed: "Couldn’t revoke.",
  connectionsRefused:
    "This connection may not manage other connections, but you can do it on the server’s command line with sidekick-admin, sidekick-companion and sidekick-webhooks.",
  connectionsTruncated:
    "The list is cut short: the oldest ended connections aren’t shown.",
  connectorNote:
    "Here you revoke access for phones, personal tokens and webhooks. The connection to Claude is managed in Claude’s settings.",
  capabilityAreas: CAPABILITY_AREAS_EN,
  capabilityVerbs: {
    read: "read",
    write: "change",
    complete: "check off",
    decide: "decide",
    erase: "delete permanently",
    add: "add",
    create: "create",
    run: "run",
  },
};

export const connectionsSv: ConnectionsLabels = {
  connectionsTitle: "Anslutningar",
  connectionKinds: {
    companion_device: "Telefon",
    personal_token: "Personlig token",
    webhook_token: "Webhook",
    browser: "Webbläsare",
  },
  watchKind: "Klocka",
  thisPhone: "Den här telefonen",
  thisWatch: "Den här klockan",
  thisConnection: "Den här anslutningen",
  thisPhoneNote:
    "Byter du telefon? Para ihop den nya först. Se sedan att allt härifrån är framme innan du kopplar från.",
  switchPhone: "Byta telefon",
  revokeSelfDetail:
    "Det här är anslutningen du använder nu. Sidekick slutar svara här direkt.",
  connectionsMeta: (active, ended) =>
    `${active === 0 ? "Ingen aktiv" : `${active} ${active === 1 ? "aktiv" : "aktiva"}`}${ended > 0 ? ` · ${ended} ${ended === 1 ? "avslutad" : "avslutade"}` : ""}`,
  connectionsEmpty: "Inga andra anslutningar.",
  connectionsEmptyHint:
    "Telefoner, webbläsare, personliga token och webhooks som når Sidekick visas här.",
  noneActive: "Ingen anslutning är aktiv just nu.",
  usedWhen: (when) => `använd ${when}`,
  neverUsed: "aldrig använd",
  validUntil: (date) => `Gäller till ${date}`,
  validUntilRevoked: "Gäller tills den återkallas",
  expiredOn: (date) => `gick ut ${date}`,
  revokedWhen: (when) => `återkallad ${when}`,
  capabilitiesCount: (count) =>
    count === 1 ? "1 behörighet" : `${count} behörigheter`,
  capabilitiesLabel: (count, title) =>
    `${count === 1 ? "1 behörighet" : `${count} behörigheter`} för ${title}`,
  endedFold: (count) => `Avslutade (${count})`,
  revoke: "Återkalla",
  revokeLabel: (title) => `Återkalla ${title}`,
  revoking: "Återkallar…",
  revokeQuestion: (title) => `Återkalla åtkomsten för ${title}?`,
  revokeDetail: {
    companion_device:
      "Telefonen förlorar åtkomsten till Sidekick direkt. För att ansluta igen måste du para ihop den på nytt. Det går inte att ångra.",
    personal_token:
      "Token förlorar åtkomsten till Sidekick direkt. För att ansluta igen måste du skapa en ny token. Det går inte att ångra.",
    webhook_token:
      "Webhooken förlorar åtkomsten till Sidekick direkt. För att ansluta igen måste du skapa en ny token. Det går inte att ångra.",
    browser:
      "Webbläsaren loggas ut från Sidekick direkt. För att logga in igen behöver du en ny kod från servern. Det går inte att ångra.",
  },
  revokeWatchDetail:
    "Klockan förlorar åtkomsten till Sidekick direkt. För att ansluta igen måste du para ihop den på nytt. Det går inte att ångra.",
  revokeScope:
    "Det gäller bara åtkomsten. Det som redan finns på servern och Sidekicks minne ändras inte.",
  revokeDeviceQueue: (title) =>
    `Ändringar som fortfarande väntar på ${title} kommer inte fram till servern.`,
  revokeSwitchLead: "Byter du telefon?",
  revokeSwitch: (title, pairFirst) =>
    `${pairFirst ? "Para ihop den nya telefonen först. " : ""}Vad som väntar på ${title} syns inte härifrån. Öppna Inställningar och Byta telefon där: då står det när allt är framme.`,
  revokeLostLead: "Borttappad telefon?",
  revokeLost: (title) =>
    `Återkalla nu. Ändringar som bara finns på ${title} kommer inte fram till servern. Utkasten där är krypterade och raderas med sina nycklar nästa gång telefonen når servern.`,
  revokeYes: "Återkalla",
  revokeNo: "Avbryt",
  revokedReceipt: (title) => `Åtkomsten för ${title} är återkallad`,
  revokeForbidden:
    "Den här anslutningen får inte återkalla andra anslutningar.",
  revokeOwnDevice:
    "En telefon kan inte återkalla sig själv. Återkalla den från en annan enhet eller koppla från den i dess egna inställningar.",
  revokeGone: "Anslutningen finns inte längre. Listan uppdateras.",
  revokeFailed: "Det gick inte att återkalla.",
  connectionsRefused:
    "Den här anslutningen får inte hantera andra anslutningar, men du kan göra det på serverns kommandorad med sidekick-admin, sidekick-companion och sidekick-webhooks.",
  connectionsTruncated:
    "Listan är avkortad: de äldsta avslutade anslutningarna visas inte.",
  connectorNote:
    "Här återkallar du åtkomst för telefoner, personliga token och webhooks. Kopplingen till Claude hanteras i Claudes inställningar.",
  capabilityAreas: CAPABILITY_AREAS_SV,
  capabilityVerbs: {
    read: "läsa",
    write: "ändra",
    complete: "bocka av",
    decide: "besluta",
    erase: "radera för gott",
    add: "lägga till",
    create: "skapa",
    run: "köra",
  },
};

/**
 * Whether a paired device is a watch. The server keeps no kind of device, but only the `watch` preset reads today's
 * tasks without reading all tasks.
 */
export function isWatch(
  connection: Pick<ConnectionRecord, "kind" | "capabilities">,
): boolean {
  return (
    connection.kind === "companion_device" &&
    connection.capabilities.includes("companion:today:read") &&
    !connection.capabilities.includes("companion:tasks:read")
  );
}

/** The prefixes that only say which kind of credential holds the capability, not what it allows. */
const HOLDER_PREFIXES = new Set(["companion", "webhook"]);

/**
 * A connection's capabilities as a few human lines, one per area in the order they first appear: "Uppgifter: läsa,
 * bocka av", "Notiser". A capability whose area is unknown is its own line, as it arrived, so nothing is hidden.
 */
export function capabilityLines(
  capabilities: readonly string[],
  labels: Pick<ConnectionsLabels, "capabilityAreas" | "capabilityVerbs">,
): string[] {
  const groups = new Map<string, string[]>();
  for (const capability of capabilities) {
    const parts = capability.split(":");
    if (parts.length > 1 && HOLDER_PREFIXES.has(parts[0] ?? "")) parts.shift();
    const area = labels.capabilityAreas[parts[0] ?? ""];
    if (!area) {
      groups.set(capability, []);
      continue;
    }
    const verb = parts.slice(1).join(":");
    const verbs = groups.get(area) ?? [];
    if (verb) verbs.push(labels.capabilityVerbs[verb] ?? verb);
    groups.set(area, verbs);
  }
  return [...groups].map(([area, verbs]) =>
    verbs.length > 0 ? `${area}: ${verbs.join(", ")}` : area,
  );
}
