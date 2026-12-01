import type { ShoppingItem } from "./transport";
import "../mcp-apps/ui/tokens.css";
import "../mcp-apps/ui/family.css";
import "./shopping.css";

/**
 * A decimal quantity in the list's locale, without trailing zeros: "1.000" reads "1", "1.5" reads
 * "1,5" in Swedish and "1.5" in English. The decimals are kept as far as they go. A value that is
 * not a plain decimal is returned unchanged.
 */
export function formatQuantity(value: number | string, locale: string): string {
  const text = String(value);
  const match = /^-?\d+(?:\.(\d+))?$/.exec(text);
  if (!match) return text;
  const number = Number(text);
  if (!Number.isFinite(number)) return text;
  const decimals = match[1]?.length ?? 0;
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits: Math.min(decimals, 20),
  }).format(number);
}

/**
 * Quantity and unit as text, for example "2 l", "1,5 l" or "12 st". A quantity has a unit (designsystem §1.6):
 * without one it counts pieces: "8 st" in Swedish, the bare number "8" in English. The locale is the list labels' dateLocale; it defaults to English.
 */
export function quantityText(
  item: Pick<ShoppingItem, "quantity" | "unit">,
  locale = "en-GB",
): string {
  const quantity = formatQuantity(item.quantity, locale);
  const unit = item.unit || (locale.startsWith("sv") ? "st" : "");
  return unit ? `${quantity} ${unit}` : quantity;
}

/**
 * Whether the quantity is only the stored default: 1 with no unit. "1 st" keeps its amount, since a
 * unit means someone set it.
 */
export function isDefaultAmount(item: ShoppingItem, locale: string): boolean {
  return !item.unit && formatQuantity(item.quantity, locale) === "1";
}

/**
 * One open item as text: "Milk · 2 l", or only the name when the item has no unit and a quantity of
 * one, so the standard count is not repeated as "Havregryn · 1". A unit keeps the quantity ("1 st").
 */
export function cardItemText(item: ShoppingItem, locale: string): string {
  if (isDefaultAmount(item, locale)) return item.name;
  return `${item.name} · ${quantityText(item, locale)}`;
}
