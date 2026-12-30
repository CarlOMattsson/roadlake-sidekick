import type { AttentionLabels } from "./attention-labels";
import type { AttentionDigest, AttentionSource } from "./attention-native";

/** A source by its channel, or by what the app's one row without a channel holds. */
export function channelName(
  source: AttentionSource,
  { conversations, otherChannel, unnamedChannel }: AttentionLabels,
): string {
  if (source.channel) return source.channel;
  if (source.conversation) return conversations;
  return source.ownChannel ? unnamedChannel : otherChannel;
}

/** "11 januari", with the year when it is another than this one. */
export function dayOf(
  millis: number,
  now: number,
  { dateLocale }: AttentionLabels,
): string {
  const sameYear =
    new Date(millis).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(dateLocale, {
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(millis);
}

/** "sön 10 jan. 13:00": the date too, since an ongoing stop may be older than a week. */
export function momentOf(millis: number, labels: AttentionLabels): string {
  return new Intl.DateTimeFormat(labels.dateLocale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(millis);
}

/** When the next digest comes, "kl. 17:30" or "i morgon kl. 12:00": never further off than that. */
export function nextDigest(
  { nextAt }: AttentionDigest,
  { dateLocale, collect }: AttentionLabels,
): string | undefined {
  if (nextAt === undefined) return undefined;
  const time = new Intl.DateTimeFormat(dateLocale, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(nextAt);
  return collect.at(
    time,
    new Date(nextAt).toDateString() !== new Date().toDateString(),
  );
}
