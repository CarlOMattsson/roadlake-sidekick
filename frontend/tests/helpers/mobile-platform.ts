import type { MobilePlatform } from "@/mobile/platform";

/**
 * A simulated phone platform (no native shell): system Back is pressed with `pressBack`, which the app's handler takes,
 * and `resume` brings the app back to the foreground.
 */
export function simulatedPlatform(): MobilePlatform & {
  pressBack: () => boolean;
  resume: () => void;
} {
  let back: (() => boolean) | undefined;
  const resumed = new Set<() => void>();
  return {
    onBack: (handler) => {
      back = handler;
      // Like the native stack: leaving removes only what this call registered.
      return () => {
        if (back === handler) back = undefined;
      };
    },
    launchSearch: () => "",
    onLaunchSearch: () => () => undefined,
    onResume: (listener) => {
      resumed.add(listener);
      return () => void resumed.delete(listener);
    },
    safeAreaInsets: () => undefined,
    pressBack: () => back?.() ?? false,
    resume: () => {
      for (const listener of resumed) listener();
    },
  };
}
