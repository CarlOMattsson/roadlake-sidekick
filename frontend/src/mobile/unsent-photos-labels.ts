/** The words of the notice before Back closes the app with photos not uploaded (unsent-photos-notice.tsx). */
export const unsentPhotosLabels = {
  sv: {
    closing: (count: number) =>
      count === 1
        ? "1 foto har inte laddats upp och försvinner om appen stängs. Tryck Tillbaka igen för att stänga."
        : `${count} foton har inte laddats upp och försvinner om appen stängs. Tryck Tillbaka igen för att stänga.`,
    ok: "OK",
  },
  en: {
    closing: (count: number) =>
      count === 1
        ? "1 photo has not uploaded and is lost if the app closes. Press Back again to close."
        : `${count} photos have not uploaded and are lost if the app closes. Press Back again to close.`,
    ok: "OK",
  },
};
