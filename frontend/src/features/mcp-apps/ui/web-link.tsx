import type { ReactNode } from "react";

import { webAddress } from "../web-address";

/**
 * A link out of the app: the host opens it, and the frame stays where it is. It checks the address itself, whoever
 * gives it: anything but an absolute http(s) one leaves the words and no anchor.
 */
export function WebLink({
  href,
  onOpenLink,
  className,
  children,
}: {
  href: string;
  onOpenLink?: (url: string) => void;
  className?: string;
  children: ReactNode;
}) {
  const address = webAddress(href);
  if (address === undefined) return <>{children}</>;
  return (
    <a
      className={className}
      href={address}
      target="_blank"
      rel="noopener noreferrer nofollow"
      onClick={(event) => {
        if (!onOpenLink) return;
        event.preventDefault();
        onOpenLink(address);
      }}
    >
      {children}
    </a>
  );
}
