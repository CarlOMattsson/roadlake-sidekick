import { useEffect, useRef } from "react";

import type { SidekickShellProps } from "./shell-types";

/**
 * Hands the host's system Back (`registerBack`, the phone's) the shell's answer to it: `onBack` as it is in the latest
 * render, true when the shell took the Back and false when it is the host's. Registered once for as long as the host
 * keeps the same `registerBack`.
 */
export function useSystemBack(
  registerBack: SidekickShellProps["registerBack"],
  onBack: () => boolean,
): void {
  const latest = useRef<() => boolean>(() => false);
  useEffect(() => {
    latest.current = onBack;
  });
  useEffect(() => {
    if (!registerBack) return undefined;
    registerBack(() => latest.current());
    return () => registerBack(undefined);
  }, [registerBack]);
}
