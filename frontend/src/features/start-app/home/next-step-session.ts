/**
 * The round of "Nästa steg" the owner is in, kept in the app's memory only: it lives as long as this page of the app
 * does, so the cards skipped in a round stay skipped when the home view is drawn again (after a visit to another
 * room), and it is gone when the app is opened anew. Nothing of it is stored on the device or sent to the server.
 */
import type { Round } from "./next-step-model";

let held: Round | undefined;

export function heldRound(): Round | undefined {
  return held;
}

export function holdRound(round: Round | undefined): void {
  held = round;
}
