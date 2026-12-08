import { useEffect } from "react";

/**
 * One ref-counted page scroll lock for every overlay (sheets, viewers,
 * modals). Overlays used to each save/restore `body.style.overflow` on their
 * own; when two were open and closed out of order the earlier one restored
 * "hidden" last, leaving the page frozen — on iPhone that reads as a stuck
 * screen. Here the original value is captured once, by the first lock, and
 * put back when the last lock is released.
 */
let locks = 0;
let original = "";

/** Lock page scroll. Returns an idempotent release function. */
export function lockBodyScroll(): () => void {
  if (typeof document === "undefined") return () => {};
  if (locks === 0) {
    original = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  locks += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    locks -= 1;
    if (locks === 0) document.body.style.overflow = original;
  };
}

/** Lock page scroll while `active`; always released on unmount. */
export function useScrollLock(active = true): void {
  useEffect(() => {
    if (!active) return;
    return lockBodyScroll();
  }, [active]);
}
