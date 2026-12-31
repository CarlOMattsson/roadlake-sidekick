import { useState } from "react";

import { Button } from "@/features/mcp-apps/ui/button";
import { clipboardWriter } from "@/features/mcp-apps/ui/clipboard";
import type { WebLabels } from "./web-labels";

/** A command to run in a terminal, whole and selectable, with a button that copies it where the browser lets it. */
export function CopyCommand({
  command,
  labels: t,
}: {
  command: string;
  labels: WebLabels["signIn"];
}) {
  const write = clipboardWriter();
  const [result, setResult] = useState<"copied" | "copyFailed">();
  return (
    <div className="web-command">
      <code className="web-command__text">{command}</code>
      {write ? (
        <Button
          className="sk-btn--compact"
          onClick={() => {
            write(command).then(
              () => setResult("copied"),
              () => setResult("copyFailed"),
            );
          }}
        >
          {t.copy}
        </Button>
      ) : null}
      <p className="web-command__result" role="status">
        {result ? t[result] : ""}
      </p>
    </div>
  );
}
