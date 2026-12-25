export const shoppingEn = {
  searchContact: "Find contact",
  contactSearchFailed: "Couldn’t search your contacts.",
  contactQuery: "Contact name",
  /** The recipient's name when the server sent none. */
  linkedContact: "Linked contact",
  chooseContact: "Choose contact",
  /** The ✕ of the open contact search: it leaves the recipient as it was. */
  cancelContactSearch: "Cancel search",
  changeRecipient: "Change",
  removeRecipient: "Remove",
  noContactFound: "No contact found.",
  title: "Shopping",
  create: "Create list",
  newList: "New list",
  noLists: "No lists yet.",
  listName: "List name",
  refresh: "Refresh",
  empty: "No items yet.",
  /** Under "No items yet.": what a list is for. */
  emptyHint: "What to buy. Tick items off as you shop.",
  loading: "Loading…",
  failed: "Something went wrong. Refresh the list, or try again.",
  /** The title of the view's error box: what happened, no full stop; its action is `retry`. */
  failedTitle: "Something went wrong",
  retry: "Try again",
  /** The one-line failure under a row whose bought mark could not be saved: it names the item and what was tried. */
  markFailed: (name: string, bought: boolean) =>
    `Couldn’t mark “${name}” as ${bought ? "bought" : "not bought"}`,
  batch: "Add items (separated by commas or one per line, up to 50)",
  add: "Add items",
  addItem: "Add item",
  addItemPlaceholder: "New item, e.g. 2 l milk, eggs",
  addItemButton: "Add",
  close: "Close",
  backToLists: "Lists",
  moreActions: "More options",
  edit: "Edit",
  /** The change button's name for assistive technology, so each row's button says which item it opens. */
  editNamed: (name: string) => `Edit ${name}`,
  /** The change form's list choice: the item moves to the list picked. */
  list: "List",
  save: "Save",
  cancel: "Cancel",
  name: "Item",
  quantity: "Quantity",
  unit: "Unit",
  store: "Store",
  note: "Notes",
  product: "Product link",
  recipient: "Gift recipient (optional)",
  occasion: "Occasion",
  target: "Target date (optional)",
  offer: "Offer",
  price: "Offer price",
  regular: "Regular price (optional)",
  regularPrice: "Regular price",
  /** The row's meta line: the regular price beside the offer price, and the date the gift is wanted by. */
  regularShort: (price: string) => `was ${price}`,
  untilDate: (date: string) => `by ${date}`,
  /** A bought item's meta line, in "Bought": the day it was ticked off. */
  boughtOn: (date: string) => `bought ${date}`,
  /** Said once above the bought items when their circle is a way back to the open list; with a fine pointer it says click. */
  buyAgainTip: "Tap the circle to put an item back on the list.",
  buyAgainKeys: "Click the circle to put an item back on the list.",
  /** The closed offer fold's line, the offer's price and its end (the end of the offer is left out when unknown). */
  offerSummary: (price: string, until: string) =>
    until ? `Offer: ${price} until ${until}` : `Offer: ${price}`,
  dateLocale: "en-GB",
  currency: "Currency",
  from: "Valid from",
  until: "Valid until",
  source: "Source",
  sourceUrl: "Source link",
  checked: "Date checked",
  current: "Valid on the date shown",
  expired: "Expired",
  upcoming: "Upcoming",
  none: "No offer",
  purchased: "Bought",
  archive: "Archive list",
  restore: "Restore list",
  rename: "Rename list",
  archived: "Archived · read-only",
  next: "Next page",
  previous: "Previous page",
  page: "Page",
  hint: "Keep one list per purpose: groceries, furniture, gifts. Dates are optional.",
  priceInvalid: "Enter a price like 19.90.",
  quantityInvalid: "Enter an amount like 2 or 1.5 (at most three decimals).",
  offerHint:
    "A price you noted, not a live price check. Clear the price to remove the offer.",
  evaluated: "Offers as of",
  invalidBatch: "Enter between 1 and 50 items.",
  openList: "Open list",
  editList: "Edit list",
  /** The progress line, counted as the bar fills: bought items of all ("1 of 7 bought"). */
  boughtOf: (bought: number, total: number) => `${bought} of ${total} bought`,
  allBought: "All bought.",
  /** The batch card's kicker: "Shopping · 6 left · updated 10:22" (designsystem §3); count and time when known. */
  updatedKicker: (time?: string, open?: number) =>
    ["Shopping", open === undefined ? "" : `${open} left`, "updated"]
      .filter(Boolean)
      .join(" · ") + (time ? ` ${time}` : ""),
  /** The batch card's title when the result does not name the list. */
  listFallback: "Shopping list",
  newItemPrefix: "Added:",
  /** An added item that joined one already on the list: "Milk (now 4 l)". */
  mergedNow: (name: string, amount: string) => `${name} (now ${amount})`,
  /** The receipt of an add the phone queued without a network: the items are sent when it is back. */
  addQueued: (names: string) =>
    `Waiting for connection: ${names} · sent when you’re back online`,
  /**
   * The value of a receipt line after the item's name and colon: the outcome, "Milk:
   * updated to 2 l". "merged" is said only when the result itself says the input was folded into an existing item.
   */
  /** The outcome first on an updated or merged line: "Updated: Milk, now 2 l"; a merged item without an
   *  amount "Already there: Milk". The amount's word follows the name. */
  updatedPrefix: "Updated:",
  existedPrefix: "Already there:",
  /** An added item that matched a bought one on the list: that row is back, no new row. */
  putBackPrefix: "Back on the list:",
  /**
   * Under a new row: a bought item that may be the same one (another unit, a similar name). The server never puts it
   * back by itself, so the card asks: "Bananas is already bought (2 st) — same?".
   */
  boughtMatch: (name: string, amount?: string) =>
    `${name} is already bought${amount ? ` (${amount})` : ""} — same?`,
  /** Puts the bought row back on the list and removes the new row. */
  matchSame: "Yes, put it back",
  /** Leaves both rows as they are. */
  matchKeepBoth: "Keep both",
  matchFailed: "Couldn’t change the list.",
  /** Sentences for the host model after the owner answers a possible match in the card: no names (D-058). */
  matchModelNote: {
    same: "The owner put a bought item back on the shopping list in the card and removed the new row.",
    keepBoth:
      "The owner kept both the new item and the bought one in the card.",
  },
  nowAmount: (amount: string) => `now ${amount}`,
  moreItems: (count: number) => `+${count} more`,
  /** After "Open list · ": the open items the card leaves out. */
  hiddenItems: (count: number) => `${count} more`,
  /** After "Open list" on the list's card: the open rows it leaves out. */
  moreToBuy: (count: number) => `${count} more to buy`,
  showAll: (count: number) => `Show all (${count})`,
  showFewer: "Show fewer",
  boughtCount: (count: number) => `Bought (${count})`,
  conflict: "The list was changed elsewhere and has been refreshed. Try again.",
  /** The view's box when a change met a newer version: the title, then `conflictText`. */
  conflictTitle: "The list changed elsewhere",
  conflictText: "It has been refreshed. Try again.",
  otherStore: "No store",
  storeRemaining: (store: string, open: number) => `${store} · ${open} left`,
  undoPurchase: "Undo",
  /** Deleting an item (move to the trash, with Undo): the change form's button, the receipt in the bar and the failures. */
  deleteItem: "Delete",
  deleteItemNamed: (name: string) => `Delete ${name}`,
  itemTrashed: (name: string) => `Deleted: ${name}`,
  undoTrash: "Undo",
  itemRestoreFailed: (name: string) => `Couldn’t undo deleting “${name}”`,
  /** The quick changes of an open row in the store view: the amount steps and the row menu. */
  increaseQuantity: (name: string) => `Increase quantity of ${name}`,
  decreaseQuantity: (name: string) => `Decrease quantity of ${name}`,
  /** Said politely after a step: the item and its amount now. */
  quantityNow: (name: string, amount: string) => `${name}: ${amount}`,
  rowMenu: (name: string) => `More options for ${name}`,
  moveToList: (list: string) => `Move to ${list}`,
  /** The receipt of a move, with its Undo. */
  itemMoved: (name: string, list: string) => `Moved to ${list}: ${name}`,
  undoMove: "Undo",
  /** The Ångra of an add of one new item: it deletes the item again. */
  undoAdd: "Undo",
  itemMoveUndoFailed: (name: string) => `Couldn’t undo moving “${name}”`,
  queued: "Waiting…",
  /** A purchase made without a network: it waits on the phone and is sent once there is one. */
  waitingForNetwork: "Syncs when you’re back online",
  /** The status line of an item row whose change waits on the phone for a network. */
  waitingToSync: "Syncs when you’re back online",
  /** The same in the room of a held row's quick controls, while the receipt bar shows. */
  waitingShort: "Waiting",
  /** Under the row of an item whose purchase, ticked without a network, did not get through (refused-notice.tsx). */
  refusedPurchase: (bought: boolean, reason: "expired" | "rejected") =>
    `${bought ? "Not saved as bought" : "Not put back on the list"}: ${
      reason === "expired"
        ? "the change waited for over 7 days."
        : "the server didn’t accept the change."
    }`,
  /** Settles it without a change: the item stays as the list has it. */
  leaveAsIs: "Leave it",
  /** The receipt's way to the row it tells of. */
  show: "Show",
  /** The names, for assistive technology, of the row's Undo and of the circle, for a purchase waiting on the phone. */
  undoBoughtNamed: (name: string) => `Undo bought: ${name}`,
  undoBoughtRing: (name: string) => `Undo marking ${name} as bought`,
  /**
   * Over a list read from the phone's offline copy, with when it was last fetched ("today at 08:00", "yesterday at
   * 18:20", "14 Dec at 09:15"), then `offlineHint`: what still works.
   */
  offlineCopy: (when: string) => `Offline · fetched ${when}`,
  offlineHint:
    "You can tick off and add items. Changes sync when you’re back online.",
  /** After the progress and on the closed `boughtCount` fold: the purchases still waiting on the phone. */
  waitingCount: (count: number) => `${count} to sync`,
  /**
   * Back online: what the outbox's purchases came to on the list read after it (use-back-online.ts), what was not saved
   * first.
   */
  backOnline: (synced: number, missed: readonly string[]) =>
    [
      missed.length > 0 ? `Not saved: ${missed.join(", ")}.` : "",
      synced === 0
        ? ""
        : missed.length > 0
          ? synced === 1
            ? "1 other change synced."
            : `${synced} other changes synced.`
          : `${synced === 1 ? "1 change" : `${synced} changes`} synced when the network came back.`,
    ]
      .filter(Boolean)
      .join(" "),
  /** A purchase the phone is sending right now could not be undone (its undo could not be queued): tap again. */
  takeBackSending: (name: string) =>
    `“${name}” is being sent now and the undo could not be queued. Try again`,
  /** A change that could not wait on the phone failed for want of a connection. */
  markOffline: (name: string, bought: boolean) =>
    `No connection: “${name}” wasn’t marked as ${bought ? "bought" : "not bought"}`,
  failedOffline:
    "No connection. The change wasn’t saved. Try again when you’re back online.",
  offlineTitle: "No connection",
  /** The meta line of a bought row while its Undo holds: "Bought · Undo". */
  bought: "Bought",
  /** The meta line of an item ticked off as not bought while its Undo holds: "Not bought · Undo". */
  notBought: "Not bought",
  /** The receipt of a tick, with its Undo: the item is named. */
  boughtReceipt: (name: string) => `${name} marked as bought.`,
  notBoughtReceipt: (name: string) => `${name} marked as not bought.`,
  /** The circle's name: the circle ticks, the rest of the row opens the change form. */
  markBought: (name: string) => `Mark ${name} as bought`,
  markOpen: (name: string) => `Mark ${name} as not bought`,
  /** The tip last in the store view's list, until a row's change form is first opened. */
  holdTip: "Tap the circle when you’ve bought an item, or the item to edit it.",
  /** The same tip with a fine pointer (mouse, trackpad), also the row's aria-description there. */
  holdKeys: "Click an item or press Shift+F10 to edit it.",
  /** Under the create field when the add failed; the typed text stays. */
  saveFailed: "Couldn’t save. Try again.",
  /** The change form's toggle for the fields after item, quantity, unit and store. */
  moreFields: "More fields",
  moreFieldsFilled: (count: number) => `${count} filled`,
  /** The picker's heading (no list chosen) and its + for a new list. */
  lists: "Lists",
  newListPlaceholder: "New list, e.g. Groceries",
  /** One line under "No lists yet." in the empty picker. */
  pickerHint: "One list per purpose: groceries, furniture, gifts.",
  /** The meta line of a list row: "7 left · updated today". */
  listLeft: (count: number) => (count === 0 ? "Nothing left" : `${count} left`),
  listUpdated: (day: string) =>
    `updated ${day.charAt(0).toLocaleLowerCase("en") + day.slice(1)}`,
  /** A day and a clock time together: "yesterday at 10:00". */
  dayAt: (day: string, time: string) => `${day} at ${time}`,
  /** The folded group of archived lists, last in the picker: "Archived (2)". */
  archivedLists: (count: number) => `Archived (${count})`,
  /** The example under "No lists yet." and under an empty list: one sentence to say to Claude. */
  emptyListsExample: "Add milk and eggs to my shopping list",
  emptyListExample: (list: string) => `Add coffee to ${list}`,
  /** The inline picker's heading, a count (design rule 1): "2 lists". */
  listsCount: (count: number) => (count === 1 ? "1 list" : `${count} lists`),
  /** The inline picker's open link (design rule 2): the room in fullscreen. */
  openShopping: "Open Shopping",
  /** The row menu's way out, beside the item's name. */
  closeMenu: "Close menu",
};
export type ShoppingLabels = typeof shoppingEn;
export const shoppingSv: ShoppingLabels = {
  searchContact: "Sök kontakt",
  contactSearchFailed: "Det gick inte att söka bland kontakterna.",
  contactQuery: "Kontaktens namn",
  linkedContact: "Kopplad kontakt",
  chooseContact: "Välj kontakt",
  cancelContactSearch: "Avbryt sökning",
  changeRecipient: "Byt",
  removeRecipient: "Ta bort",
  noContactFound: "Ingen kontakt hittades.",
  title: "Inköp",
  create: "Skapa lista",
  newList: "Ny lista",
  noLists: "Inga listor än.",
  listName: "Listans namn",
  refresh: "Uppdatera",
  empty: "Inga varor än.",
  emptyHint: "Det du ska handla. Bocka av varorna i butiken.",
  loading: "Laddar…",
  failed: "Något gick fel. Uppdatera listan eller försök igen.",
  failedTitle: "Något gick fel",
  retry: "Försök igen",
  markFailed: (name: string, bought: boolean) =>
    `Det gick inte att markera ”${name}” som ${bought ? "köpt" : "inte köpt"}`,
  batch: "Lägg till varor (komma eller en per rad, högst 50)",
  add: "Lägg till varor",
  addItem: "Lägg till vara",
  addItemPlaceholder: "Ny vara, t.ex. 2 l mjölk, ägg",
  addItemButton: "Lägg till",
  close: "Stäng",
  backToLists: "Listor",
  moreActions: "Fler val",
  edit: "Redigera",
  editNamed: (name: string) => `Redigera ${name}`,
  list: "Lista",
  save: "Spara",
  cancel: "Avbryt",
  name: "Vara",
  quantity: "Antal",
  unit: "Enhet",
  store: "Butik",
  note: "Anteckningar",
  product: "Produktlänk",
  recipient: "Presentmottagare (valfritt)",
  occasion: "Tillfälle",
  target: "Önskat datum (valfritt)",
  offer: "Erbjudande",
  price: "Erbjudandepris",
  regular: "Ordinarie pris (valfritt)",
  regularPrice: "Ordinarie pris",
  regularShort: (price: string) => `ord. ${price}`,
  untilDate: (date: string) => `till ${date}`,
  boughtOn: (date: string) => `köpt ${date}`,
  buyAgainTip: "Tryck på ringen för att lägga tillbaka varan på listan.",
  buyAgainKeys: "Klicka på ringen för att lägga tillbaka varan på listan.",
  offerSummary: (price: string, until: string) =>
    until ? `Erbjudande: ${price} t.o.m. ${until}` : `Erbjudande: ${price}`,
  dateLocale: "sv-SE",
  currency: "Valuta",
  from: "Gäller från",
  until: "Gäller till",
  source: "Källa",
  sourceUrl: "Källänk",
  checked: "Kontrollerat datum",
  current: "Giltigt på visat datum",
  expired: "Utgånget",
  upcoming: "Kommande",
  none: "Inget erbjudande",
  purchased: "Köpta",
  archive: "Arkivera lista",
  restore: "Återställ lista",
  rename: "Byt namn",
  archived: "Arkiverad · endast läsning",
  next: "Nästa sida",
  previous: "Föregående sida",
  page: "Sida",
  hint: "Ha en lista per syfte: vardag, möbler, presenter. Datum är valfria.",
  priceInvalid: "Ange ett pris som 19,90.",
  quantityInvalid: "Ange ett antal som 2 eller 1,5 (högst tre decimaler).",
  offerHint:
    "Ett pris du noterat, inte ett aktuellt pris. Töm priset för att ta bort erbjudandet.",
  evaluated: "Erbjudanden per",
  invalidBatch: "Ange mellan 1 och 50 varor.",
  openList: "Öppna listan",
  editList: "Redigera lista",
  boughtOf: (bought: number, total: number) => `${bought} av ${total} köpta`,
  allBought: "Allt är köpt.",
  updatedKicker: (time?: string, open?: number) =>
    ["Inköp", open === undefined ? "" : `${open} kvar`, "uppdaterad"]
      .filter(Boolean)
      .join(" · ") + (time ? ` ${time}` : ""),
  listFallback: "Inköpslista",
  newItemPrefix: "Tillagd:",
  mergedNow: (name: string, amount: string) => `${name} (nu ${amount})`,
  addQueued: (names: string) =>
    `Väntar på anslutning: ${names} · skickas när du är ansluten igen`,
  updatedPrefix: "Uppdaterad:",
  existedPrefix: "Fanns redan:",
  putBackPrefix: "Tillbaka på listan:",
  boughtMatch: (name: string, amount?: string) =>
    `${name} finns redan som köpt${amount ? ` (${amount})` : ""} — samma?`,
  matchSame: "Ja, lägg tillbaka",
  matchKeepBoth: "Behåll båda",
  matchFailed: "Det gick inte att ändra listan.",
  matchModelNote: {
    same: "Användaren lade tillbaka en köpt vara på inköpslistan i kortet och tog bort den nya raden.",
    keepBoth: "Användaren behöll både den nya varan och den köpta i kortet.",
  },
  nowAmount: (amount: string) => `nu ${amount}`,
  moreItems: (count: number) => `+${count} fler`,
  hiddenItems: (count: number) => `${count} till`,
  moreToBuy: (count: number) => `${count} till att köpa`,
  showAll: (count: number) => `Visa alla (${count})`,
  showFewer: "Visa färre",
  boughtCount: (count: number) => `Köpta (${count})`,
  conflict: "Listan har ändrats på annat håll och är uppdaterad. Försök igen.",
  conflictTitle: "Listan har ändrats på annat håll",
  conflictText: "Den är uppdaterad nu. Försök igen.",
  otherStore: "Utan butik",
  storeRemaining: (store: string, open: number) => `${store} · ${open} kvar`,
  undoPurchase: "Ångra",
  deleteItem: "Ta bort",
  deleteItemNamed: (name: string) => `Ta bort ${name}`,
  itemTrashed: (name: string) => `Borttagen: ${name}`,
  undoTrash: "Ångra",
  itemRestoreFailed: (name: string) =>
    `Det gick inte att ångra borttagningen av “${name}”`,
  increaseQuantity: (name: string) => `Öka antal ${name}`,
  decreaseQuantity: (name: string) => `Minska antal ${name}`,
  quantityNow: (name: string, amount: string) => `${name}: ${amount}`,
  rowMenu: (name: string) => `Fler val för ${name}`,
  moveToList: (list: string) => `Flytta till ${list}`,
  itemMoved: (name: string, list: string) => `Flyttad till ${list}: ${name}`,
  undoMove: "Ångra",
  undoAdd: "Ångra",
  itemMoveUndoFailed: (name: string) =>
    `Det gick inte att ångra flytten av “${name}”`,
  queued: "Väntar…",
  waitingForNetwork: "Synkas när nätet är tillbaka",
  waitingToSync: "Synkas när nätet är tillbaka",
  waitingShort: "Väntar",
  refusedPurchase: (bought: boolean, reason: "expired" | "rejected") =>
    `${bought ? "Sparades inte som köpt" : "Lades inte tillbaka på listan"}: ${
      reason === "expired"
        ? "ändringen väntade i över 7 dagar."
        : "servern tog inte emot ändringen."
    }`,
  leaveAsIs: "Låt vara",
  show: "Visa",
  undoBoughtNamed: (name: string) => `Ångra köpt: ${name}`,
  undoBoughtRing: (name: string) => `Ångra att ${name} markerades som köpt`,
  offlineCopy: (when: string) => `Offline · hämtad ${when}`,
  offlineHint:
    "Du kan bocka av och lägga till varor. Ändringarna synkas när nätet är tillbaka.",
  waitingCount: (count: number) => `${count} synkas senare`,
  backOnline: (synced: number, missed: readonly string[]) =>
    [
      missed.length > 0 ? `Sparades inte: ${missed.join(", ")}.` : "",
      synced === 0
        ? ""
        : missed.length > 0
          ? synced === 1
            ? "1 annan ändring synkades."
            : `${synced} andra ändringar synkades.`
          : `${synced === 1 ? "1 ändring" : `${synced} ändringar`} synkades när nätet kom tillbaka.`,
    ]
      .filter(Boolean)
      .join(" "),
  takeBackSending: (name: string) =>
    `”${name}” skickas just nu och ångringen kunde inte köas. Försök igen`,
  markOffline: (name: string, bought: boolean) =>
    `Ingen anslutning: ”${name}” markerades inte som ${bought ? "köpt" : "ej köpt"}`,
  failedOffline:
    "Ingen anslutning. Ändringen sparades inte. Försök igen när nätet är tillbaka.",
  offlineTitle: "Ingen anslutning",
  bought: "Köpt",
  notBought: "Inte köpt",
  boughtReceipt: (name: string) => `${name} markerad som köpt.`,
  notBoughtReceipt: (name: string) => `${name} markerad som ej köpt.`,
  markBought: (name: string) => `Markera ${name} som köpt`,
  markOpen: (name: string) => `Markera ${name} som ej köpt`,
  holdTip: "Tryck på ringen när du köpt något, eller på varan för att ändra.",
  holdKeys: "Klicka på en vara eller tryck Shift+F10 för att ändra.",
  saveFailed: "Det gick inte att spara. Försök igen.",
  moreFields: "Fler fält",
  moreFieldsFilled: (count: number) =>
    count === 1 ? "1 ifyllt" : `${count} ifyllda`,
  lists: "Listor",
  newListPlaceholder: "Ny lista, t.ex. Veckohandling",
  pickerHint: "En lista per syfte: vardag, möbler, presenter.",
  listLeft: (count: number) => (count === 0 ? "Inget kvar" : `${count} kvar`),
  listUpdated: (day: string) =>
    `uppdaterad ${day.charAt(0).toLocaleLowerCase("sv") + day.slice(1)}`,
  dayAt: (day: string, time: string) => `${day} ${time}`,
  archivedLists: (count: number) => `Arkiverade (${count})`,
  emptyListsExample: "Lägg till mjölk och ägg på inköpslistan",
  emptyListExample: (list: string) => `Lägg till kaffe på listan ${list}`,
  listsCount: (count: number) => (count === 1 ? "1 lista" : `${count} listor`),
  openShopping: "Öppna Inköp",
  closeMenu: "Stäng menyn",
};
