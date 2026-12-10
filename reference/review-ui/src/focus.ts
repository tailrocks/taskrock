// Keyboard focus survives a re-render, a menu closing and a dialog closing: a control is found again by its `data-key`.
export interface FocusKey {
  readonly act: string;
  readonly key: string;
}

/** The key of the focused control, or null when it has none (focus is on the page, or on a control that is not re-rendered). */
export function focusKeyOf(el: Element | null): FocusKey | null {
  return el instanceof HTMLElement && el.dataset["key"] ? { act: el.dataset["act"] ?? "", key: el.dataset["key"] } : null;
}

/**
 * Put focus back on the control with `k` inside `root`. A control inside a menu that has closed focuses the menu's button instead.
 * Returns whether something took focus.
 */
export function restoreFocus(root: ParentNode, k: FocusKey | null, strict = false): boolean {
  if (!k) return false;
  for (const el of root.querySelectorAll<HTMLElement>("[data-key]")) {
    if (el.dataset["key"] !== k.key || (strict && el.dataset["act"] !== k.act)) continue;
    const menu = el.closest("details");
    const target = menu && !menu.open ? menu.querySelector<HTMLElement>("summary") : el;
    if (!target) continue;
    target.focus({ preventScroll: true });
    return document.activeElement === target;
  }
  return false;
}

/** Replace the content of `el` with `markup` without dropping keyboard focus that was inside it: the same control (by key) takes it back. */
export function replaceKeepingFocus(el: Element, markup: string): void {
  const active = document.activeElement;
  const k = active && el.contains(active) ? focusKeyOf(active) : null;
  el.innerHTML = markup;
  restoreFocus(el, k);
}
