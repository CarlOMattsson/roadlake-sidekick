/**
 * When a choice takes effect, in the same short sentence in every room: at once, when the owner saves, or when the
 * owner confirms. A room puts the sentence by the control it is about, so a tap is
 * predictable before it is made. English is the type, Swedish the default.
 */
export const effectEn = {
  now: "Takes effect at once.",
  save: "Takes effect when you save.",
  confirm: "Takes effect when you confirm.",
};

export const effectSv: typeof effectEn = {
  now: "Gäller direkt.",
  save: "Gäller när du sparar.",
  confirm: "Gäller när du bekräftar.",
};
