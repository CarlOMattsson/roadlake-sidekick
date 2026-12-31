/**
 * A modal of the page, in the browser's top layer: what lies under it takes neither focus nor keys. The focus returns to
 * where it was when it closes. Without `onClose` it stands until the page takes it away: Escape does nothing.
 */
import { useEffect, useRef, type ReactNode } from "react";

export function Modal({
  labelledBy,
  className,
  onClose,
  children,
}: {
  labelledBy: string;
  className: string;
  onClose?: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const before = document.activeElement;
    // jsdom lacks showModal: the attribute shows the dialog without the top layer.
    const show = () => {
      if (element.showModal) element.showModal();
      else element.setAttribute("open", "");
      // The browser gives the focus to the first control, and a field asks for it before the dialog is open.
      element.querySelector<HTMLElement>("[data-first-focus]")?.focus();
    };
    let leaving = false;
    // The browser closes a dialog by itself on a second Escape whatever `cancel` was told: then it opens again.
    const onNativeClose = () => {
      if (leaving) return;
      if (close.current) close.current();
      else show();
    };
    const onEscape = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      close.current?.();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onEscape(event);
    };
    // The backdrop is the dialog element itself, outside its content.
    const onPress = (event: MouseEvent) => {
      if (event.target === element) close.current?.();
    };
    element.addEventListener("close", onNativeClose);
    element.addEventListener("cancel", onEscape);
    element.addEventListener("keydown", onKeyDown);
    element.addEventListener("click", onPress);
    show();
    return () => {
      leaving = true;
      element.removeEventListener("close", onNativeClose);
      element.removeEventListener("cancel", onEscape);
      element.removeEventListener("keydown", onKeyDown);
      element.removeEventListener("click", onPress);
      element.close?.();
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  return (
    <dialog ref={dialog} className={className} aria-labelledby={labelledBy}>
      {children}
    </dialog>
  );
}
