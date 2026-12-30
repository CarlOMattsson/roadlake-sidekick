/**
 * The sentences of the day's photos: the add row, the caption step, the progress and the failures, and the name of the
 * block's way back. Spread into journalEn and journalSv (label-parts.ts). A photo's own names ("Foto 1") and the
 * viewer's texts come with the shared tiles (ui/photo-labels.ts).
 */
export const dayPhotoEn = {
  photosAdd: "Add photo",
  photosCaption: "Caption (optional)",
  photosCaptionHint:
    "Describe the photo for someone who can’t see it. It stays out of Claude’s memory.",
  photosSave: "Add to the day",
  photosCancel: "Cancel",
  photosPreparing: "Preparing the photo…",
  photosSaving: "Adding the photo…",
  photosAdded: "Photo added to the day.",
  photosUnreadable: "That file isn’t a picture that can be used.",
  photosFailed: "Couldn’t add the photo. Don’t close the app.",
  photosLoadFailed: "Some photos couldn’t be loaded.",
  photosRetry: "Try again",
  /** The viewer's back row: "‹ The day". */
  photosBack: "The day",
  /** The viewer's ⋯ and what follows its two choices. */
  photosEditCaption: "Edit caption",
  photosRemove: "Remove photo",
  photosCaptionSaving: "Saving the caption…",
  photosCaptionFailed: "Couldn’t save the caption.",
  photosCaptionChanged:
    "The photo was changed elsewhere. Check your text and save again.",
  photosRemoved: "Photo removed.",
  /** While more than one can be undone, the latest first. */
  photosRemovedSeveral: (count: number) => `${count} photos removed.`,
  /** Opens the photo a failed save is about. */
  photosShow: "Show photo",
  photosRemoveFailed: "Couldn’t remove the photo.",
  photosRestoreFailed: "Couldn’t undo the removal.",
};

export const dayPhotoSv: typeof dayPhotoEn = {
  photosAdd: "Lägg till foto",
  photosCaption: "Bildtext (valfri)",
  photosCaptionHint:
    "Beskriv fotot för den som inte ser det. Den hålls utanför Claudes minne.",
  photosSave: "Lägg till på dagen",
  photosCancel: "Avbryt",
  photosPreparing: "Förbereder fotot…",
  photosSaving: "Lägger till fotot…",
  photosAdded: "Fotot lades till på dagen.",
  photosUnreadable: "Filen är ingen bild som går att använda.",
  photosFailed: "Det gick inte att lägga till fotot. Stäng inte appen.",
  photosLoadFailed: "Några foton kunde inte hämtas.",
  photosRetry: "Försök igen",
  photosBack: "Dagen",
  photosEditCaption: "Ändra bildtext",
  photosRemove: "Ta bort foto",
  photosCaptionSaving: "Sparar bildtexten…",
  photosCaptionFailed: "Det gick inte att spara bildtexten.",
  photosCaptionChanged:
    "Fotot har ändrats någon annanstans. Se över din text och spara igen.",
  photosRemoved: "Fotot är borttaget.",
  photosRemovedSeveral: (count: number) => `${count} foton är borttagna.`,
  photosShow: "Visa fotot",
  photosRemoveFailed: "Det gick inte att ta bort fotot.",
  photosRestoreFailed: "Det gick inte att ångra borttagningen.",
};
