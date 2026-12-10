// The dialog over a canvas: details of a block, or the board of a task group, drawn in the page and opened with the address (`open=<id>`), so Back closes it,
// Esc closes it, and a link to it can be shared. A native modal dialog: the page behind it is inert, focus stays inside and returns to the block that opened it.
import type { Raw } from "./html";

export interface DialogContent {
  /** What the dialog is about, for its name. */
  readonly label: string;
  readonly html: Raw;
  /** Run once the markup is in and the dialog is on screen (the board draws its lines then, since they need real sizes). */
  readonly after?: (body: HTMLElement) => void;
  /** The address that closes the open task card and leaves the dialog open; null when no card is open. */
  readonly closeCard: string | null;
}
export interface DialogHost {
  /** What the address asks the dialog to show, or null for none. */
  content(): DialogContent | null;
  /** A value that changes whenever the content must be drawn again. */
  key(): string;
  /** The viewer closed it (the button, Esc, a click outside): the address has to follow. */
  closed(): void;
}

export const dialogMarkup = (): string => `<dialog class="zv-dialog" id="zv-dialog" aria-label="Details"><button type="button" class="icon-btn zv-dclose" data-act="m-close" aria-label="Close the details">×</button><div class="zv-dbody" id="zv-dbody"></div></dialog>`;

/** Make the dialog show what the address says: open, change or close it. Called after the page is drawn and on every change of the address. */
export function syncDialog(host: DialogHost): void {
  const d = document.getElementById("zv-dialog");
  const body = document.getElementById("zv-dbody");
  if (!(d instanceof HTMLDialogElement) || !body) return;
  if (!d.dataset["wired"]) {
    d.dataset["wired"] = "1";
    d.addEventListener("close", () => {
      if (d.dataset["closing"] === "1") d.dataset["closing"] = "";
      else host.closed();
    });
    // Esc with a task card open closes the card first.
    d.addEventListener("cancel", (e) => {
      const card = host.content()?.closeCard;
      if (card) {
        e.preventDefault();
        location.replace(card);
      }
    });
    // A click on the dim area outside the dialog closes it.
    d.addEventListener("click", (e) => {
      if (e.target === d) d.close();
    });
  }
  const content = host.content();
  if (!content) {
    if (d.open) {
      d.dataset["closing"] = "1";
      d.close();
    }
    delete d.dataset["key"];
    return;
  }
  const key = host.key();
  if (d.dataset["key"] !== key) {
    d.dataset["key"] = key;
    d.setAttribute("aria-label", content.label);
    body.innerHTML = content.html.value;
    d.scrollTop = 0;
  }
  if (!d.open) d.showModal();
  content.after?.(body);
}
