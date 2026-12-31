/**
 * Svenska | English: the page's language, chosen by the owner (app-language.ts). Each language is named in itself, so
 * whoever cannot read the current one still finds their own. Two buttons in one group, the chosen one pressed; each is
 * a 48 target. Drawn in the phone's settings and, smaller in look but not in target, at the top of the screens that
 * stand before the rooms (pairing on the phone, sign-in in the browser).
 */
import type { AppLocale } from "@/features/mcp-apps/app-locale";
import "./language-switch.css";

const NAMES: Record<AppLocale, string> = { sv: "Svenska", en: "English" };

export function LanguageSwitch({
  locale,
  onChange,
  label,
  compact = false,
}: {
  locale: AppLocale;
  onChange: (next: AppLocale) => void;
  /** The group's name for assistive technology (the `language` label). */
  label: string;
  /** The quiet form of the screens before the rooms: text buttons at the end of the line, no frame. */
  compact?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={compact ? "sk-language sk-language--compact" : "sk-language"}
    >
      {(["sv", "en"] as const).map((option) => (
        <button
          key={option}
          type="button"
          lang={option}
          className="sk-chip sk-language__option"
          aria-pressed={option === locale}
          onClick={() => {
            if (option !== locale) onChange(option);
          }}
        >
          {NAMES[option]}
        </button>
      ))}
    </div>
  );
}
