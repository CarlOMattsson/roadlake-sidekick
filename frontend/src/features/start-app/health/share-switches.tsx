import { useState } from "react";

import { ErrorNotice } from "../../mcp-apps/ui/states";
import { Switch } from "../../mcp-apps/ui/switch";
import { useRead } from "../../mcp-apps/ui/use-read";
import type { HealthLabels } from "./labels";
import { inLocale } from "./model";
import { afterRun, type HealthApi, type SharedPart } from "./transport";

const PARTS = ["claude_measured", "claude_own_answers"] as const;

/**
 * What the owner lets Claude read, in Claude: one switch for what is measured and one for their own answers, each with
 * the words they say yes to. With neither on, these are all the page holds (ADR-018 section 7).
 */
export function ShareSwitches({
  sharing,
  t,
  onlyOff,
  onChanged,
}: {
  sharing: NonNullable<HealthApi["sharing"]>;
  t: HealthLabels;
  /** The server would refuse a yes here and takes a no: a switch that is off stays off. */
  onlyOff: boolean;
  onChanged: () => void;
}) {
  const [read, , replace] = useRead(sharing.read);
  const [failed, setFailed] = useState(false);
  if (read.phase === "reading") return null;
  // Where the switches cannot be set from here, the page says where they are.
  if (read.phase === "failed")
    return <p className="start-health-note">{t.shareOnPhone}</p>;
  const { value } = read;
  const set = (part: SharedPart, on: boolean) => {
    setFailed(false);
    replace({ ...value, [part]: { ...value[part], on } });
    sharing
      .set(part, on, value.consent_version)
      .then(onChanged, (cause: unknown) => {
        replace(value);
        // Trying again would not help: the page reads again and says why.
        if (afterRun(cause)) onChanged();
        else setFailed(true);
      });
  };
  return (
    <div className="start-share">
      {PARTS.map((part) => (
        <div key={part} className="start-share__part">
          <p className="start-share__name">{t.claude[part]}</p>
          <Switch
            checked={value[part].on}
            label={t.claude[part]}
            disabled={onlyOff && !value[part].on}
            onChange={(on) => set(part, on)}
          />
          <p className="start-health-note">
            {inLocale(value[part].text, t.dateLocale)}
          </p>
        </div>
      ))}
      {failed ? (
        <ErrorNotice
          locale={t.dateLocale}
          placement="row"
          message={t.shareFailed}
        />
      ) : null}
    </div>
  );
}
