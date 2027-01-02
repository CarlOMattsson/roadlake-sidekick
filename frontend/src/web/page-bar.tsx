/**
 * The page's own row, over the rooms: whose page this is, whether Claude may see what is open, the way to Claude, the
 * keyboard help, and the language and sign-out. It scrolls away; the rooms' own head stays.
 */
import { useId, useRef, useState } from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { Button } from "@/features/mcp-apps/ui/button";
import { MoreIcon } from "@/features/mcp-apps/ui/icons";
import { Menu, MenuItem, menuButtonKeys } from "@/features/mcp-apps/ui/menu";
import { finePointer } from "@/features/mcp-apps/ui/shortcuts";
import { Switch } from "@/features/mcp-apps/ui/switch";
import icon from "../../../assets/brand/sidekick-favicon.svg";
import { AskClaude } from "./ask-claude";
import { webLabelsFor } from "./web-labels";

export function PageBar({
  locale,
  onLocale,
  lost,
  signOutFailed,
  shared,
  onShare,
  onKeys,
  onSignOut,
}: {
  locale: AppLocale;
  onLocale: (locale: AppLocale) => void;
  /** The server does not answer now. */
  lost: boolean;
  signOutFailed: boolean;
  /** Whether Claude may see what the page has open. */
  shared: boolean;
  onShare: (shared: boolean) => void;
  /** Opens the keyboard help of the room shown. */
  onKeys: () => void;
  onSignOut: () => void;
}) {
  const { app, bar: t } = webLabelsFor(locale);
  const [asking, setAsking] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const choose = (act: () => void) => () => {
    setMenuOpen(false);
    act();
  };
  return (
    <header className="web-bar" aria-label={t.label}>
      <h1 className="web-bar__name">
        <img src={icon} alt="" width="24" height="24" />
        {app}
      </h1>
      <p className="web-bar__status" role="status">
        {signOutFailed ? t.signOutFailed : lost ? t.lost : ""}
      </p>
      {/* A press on the words is a press on the switch, which has them as its name. */}
      <label className="web-bar__shares">
        <span aria-hidden="true">{t.shares}</span>
        <Switch checked={shared} onChange={onShare} label={t.shares} />
      </label>
      <div className="web-bar__tools">
        <Button className="sk-btn--compact" onClick={() => setAsking(true)}>
          {t.ask}
        </Button>
        {finePointer() ? (
          <Button
            variant="quiet"
            className="sk-btn--compact web-bar__keys"
            aria-keyshortcuts="?"
            onClick={onKeys}
          >
            <span className="web-bar__keys-name">{t.keys}</span>
            <kbd aria-hidden="true">?</kbd>
          </Button>
        ) : null}
        <button
          ref={more}
          type="button"
          className="sk-iconbtn"
          aria-label={t.more}
          aria-expanded={menuOpen}
          aria-controls={menuId}
          onClick={() => setMenuOpen(!menuOpen)}
          onKeyDown={menuButtonKeys(menuOpen, setMenuOpen)}
        >
          <MoreIcon />
        </button>
        <Menu
          id={menuId}
          open={menuOpen}
          anchor={more}
          overlay
          onClose={() => setMenuOpen(false)}
        >
          {(
            [
              ["sv", "Svenska"],
              ["en", "English"],
            ] as const
          ).map(([language, name]) => (
            <MenuItem
              key={language}
              label={name}
              pressed={language === locale}
              onChoose={choose(() => onLocale(language))}
            />
          ))}
          <MenuItem label={t.signOut} onChoose={choose(onSignOut)} />
        </Menu>
      </div>
      {asking ? (
        <AskClaude locale={locale} onClose={() => setAsking(false)} />
      ) : null}
    </header>
  );
}
