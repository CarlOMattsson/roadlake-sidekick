/**
 * A file that goes with a reply, in words: its name whole or shortened, what kind of file it says it is, and its size.
 * Pure, no React. The name is data from someone else: it is only ever shown, and its ending is never what is left out.
 */
import type { FileWords } from "./file-labels";

/** A name longer than this is shortened in the middle. */
const LONG_NAME = 60;
/** What a shortened name keeps of its start and its end, in characters as they are read. */
const KEPT_START = 32;
const KEPT_END = 18;

/** The name before its ending, and the ending with its dot ("" when it has none). */
export function nameParts(name: string): { stem: string; ending: string } {
  const [ending] = /\.[^.\s]{1,12}$/.exec(name) ?? [""];
  return ending.length < name.length
    ? { stem: name.slice(0, name.length - ending.length), ending }
    : { stem: name, ending: "" };
}

/** The name with its middle left out when it is long, else as it is. */
export function shortName(name: string): string {
  const read = Array.from(
    new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(name),
    (part) => part.segment,
  );
  if (read.length <= LONG_NAME) return name;
  // The end starts with a whole word when one begins near the cut.
  const end = read.slice(-KEPT_END).join("");
  return `${read.slice(0, KEPT_START).join("").trimEnd()}…${end.replace(/^\S{0,6}\s+(?=\S)/, "")}`;
}

const OFFICE = "application/vnd.openxmlformats-officedocument.";
const OPEN = "application/vnd.oasis.opendocument.";
const KINDS: Readonly<Record<string, keyof FileWords["kinds"]>> = {
  "application/msword": "document",
  [`${OFFICE}wordprocessingml.document`]: "document",
  [`${OPEN}text`]: "document",
  "application/vnd.ms-excel": "sheet",
  [`${OFFICE}spreadsheetml.sheet`]: "sheet",
  [`${OPEN}spreadsheet`]: "sheet",
  "application/vnd.ms-powerpoint": "slides",
  [`${OFFICE}presentationml.presentation`]: "slides",
  [`${OPEN}presentation`]: "slides",
  "application/zip": "archive",
  "text/plain": "text",
  "text/calendar": "calendar",
};
const FAMILIES = ["image", "audio", "video"] as const;

/** "PDF", "Kalkylark", "Bild"; a type without a word of its own stands as it was given, never guessed at. */
export function fileKind(mediaType: string, words: FileWords): string {
  if (mediaType === "application/pdf") return "PDF";
  if (mediaType === "text/csv") return "CSV";
  const kind =
    KINDS[mediaType] ??
    FAMILIES.find((family) => mediaType.startsWith(`${family}/`));
  return kind ? words.kinds[kind] : mediaType;
}

/** "1,2 MB", in the units the size reads best in. */
export function fileSize(bytes: number, locale: string): string {
  const units = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"];
  let value = bytes;
  let unit = 0;
  while (value >= 999.95 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: units[unit],
    unitDisplay: "short",
    maximumFractionDigits: 1,
  }).format(value);
}
