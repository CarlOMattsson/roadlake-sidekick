import { triageEn } from "./triage-en-labels";
import { triageSv } from "./triage-sv-labels";

export type TriageLabels = typeof triageSv;

export function triageLabelsFor(locale: string): TriageLabels {
  return locale.startsWith("sv") ? triageSv : triageEn;
}
