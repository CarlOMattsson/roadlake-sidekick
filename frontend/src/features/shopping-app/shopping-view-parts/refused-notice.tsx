import type { RefusedPurchase } from "../../mcp-apps/room-types";
import { ErrorNotice } from "../../mcp-apps/ui/states";
import type { ShoppingLabels } from "../labels";

/**
 * Under the row of an item whose purchase, ticked without a network, the phone could not get through: what was not
 * saved and why, "Try again" (a new tick of the item as it is now; not on an archived list) and "Leave it". It stays
 * until one of them is used, also when the app has been closed.
 */
export function RefusedNotice({
  labels: t,
  name,
  refused,
  onRetry,
  onLeave,
}: {
  labels: ShoppingLabels;
  name: string;
  refused: RefusedPurchase;
  onRetry?: () => void;
  onLeave: () => void;
}) {
  return (
    <div role="group" aria-label={name} className="shopping-failure">
      <ErrorNotice
        locale={t.dateLocale}
        placement="row"
        message={t.refusedPurchase(refused.purchased, refused.reason)}
        onRetry={onRetry}
      >
        <button
          type="button"
          className="sk-error-retry sk-error-retry--text"
          onClick={onLeave}
        >
          {t.leaveAsIs}
        </button>
      </ErrorNotice>
    </div>
  );
}
