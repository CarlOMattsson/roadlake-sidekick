/** The words about the files that go with a reply (ADR-015): what Claude said of each, and what a change did to them. */
export const filesEn = {
  heading: (count: number) =>
    count === 1 ? "Attachment" : `Attachments (${count})`,
  count: (count: number) =>
    `${count} ${count === 1 ? "attachment" : "attachments"}`,
  /** Said once under the list: whose word the details are. */
  unseen: (count: number) =>
    `The details come from Claude. Sidekick has not seen the ${count === 1 ? "file" : "files"}.`,
  /** Said calmly after it when files lack a checksum: what would not be noticed. */
  noChecksums:
    "Without a checksum, a swap to another file with the same name and size isn’t noticed.",
  /** On a file's own line when only some of them lack one. */
  noChecksum: "no checksum",
  wholeName: "Show the whole name",
  /** While the draft is written: files are Claude's to change, not the room's. */
  changeThem: "Ask Claude to add, replace or remove an attachment.",
  /** Past a long list, to the buttons. */
  toDecision: "Skip to the approval",
  decision: "Your decision",
  marks: {
    added: "New attachment",
    replaced: "Replaced",
    removed: "Removed",
  },
  added: (names: string) => `Attachment added: ${names}.`,
  removed: (names: string) => `Attachment removed: ${names}.`,
  replaced: (names: string) => `Attachment replaced: ${names}.`,
  /** In the line over the buttons, after how many files go along. */
  summaryReplaced: (count: number, names: string) =>
    `${count} replaced: ${names}`,
  /** After the names a notice has room for. */
  more: (count: number) => `${count} more`,
  kinds: {
    document: "Document",
    sheet: "Spreadsheet",
    slides: "Presentation",
    image: "Image",
    audio: "Audio",
    video: "Video",
    text: "Text",
    calendar: "Calendar file",
    archive: "Zip archive",
  },
};

export type FileWords = typeof filesEn;

export const filesSv: FileWords = {
  heading: (count) => (count === 1 ? "Bilaga" : `Bilagor (${count})`),
  count: (count) => `${count} ${count === 1 ? "bilaga" : "bilagor"}`,
  unseen: (count) =>
    `Uppgifterna kommer från Claude. Sidekick har inte sett ${count === 1 ? "filen" : "filerna"}.`,
  noChecksums:
    "Utan kontrollsumma märks det inte om en fil byts mot en annan med samma namn och storlek.",
  noChecksum: "utan kontrollsumma",
  wholeName: "Visa hela namnet",
  changeThem: "Be Claude lägga till, byta ut eller ta bort en bilaga.",
  toDecision: "Hoppa till godkännandet",
  decision: "Ditt beslut",
  marks: { added: "Ny bilaga", replaced: "Utbytt", removed: "Borttagen" },
  added: (names) => `Bilaga: ${names} lades till.`,
  removed: (names) => `Bilaga: ${names} togs bort.`,
  replaced: (names) => `Bilaga: ${names} byttes ut.`,
  summaryReplaced: (count, names) =>
    `${count} ${count === 1 ? "utbytt" : "utbytta"}: ${names}`,
  more: (count) => `${count} till`,
  kinds: {
    document: "Dokument",
    sheet: "Kalkylark",
    slides: "Presentation",
    image: "Bild",
    audio: "Ljud",
    video: "Video",
    text: "Text",
    calendar: "Kalenderfil",
    archive: "Zip-arkiv",
  },
};
