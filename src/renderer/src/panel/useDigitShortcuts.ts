import { useEffect, useRef } from "react";

// T3 binds 1-9 to the active question's options while no field holds focus.
// Only the first enabled card claims shortcuts so multiple pending questions never double-fire.
const activeCards: symbol[] = [];

/** True while focus sits where a digit is text or a menu's own shortcut, not an option pick. */
function typingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;

  if (target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return true;

  return target.closest('[role="menu"], [role="dialog"], [role="listbox"]') !== null;
}

/** Calls `onDigit` with the zero-based position for keys 1..`count` (at most 9) while `enabled`. */
export function useDigitShortcuts(enabled: boolean, count: number, onDigit: (position: number) => void) {
  const handler = useRef(onDigit);
  handler.current = onDigit;

  useEffect(() => {
    if (!enabled || count < 1 || count > 9) return;
    const token = Symbol();
    activeCards.push(token);

    const onKeyDown = (event: KeyboardEvent) => {
      if (activeCards[0] !== token) return;

      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;

      if (typingTarget(event.target)) return;

      const digit = Number.parseInt(event.key, 10);

      if (!Number.isInteger(digit) || digit < 1 || digit > count) return;
      event.preventDefault();
      handler.current(digit - 1);
    };

    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      const index = activeCards.indexOf(token);

      if (index !== -1) activeCards.splice(index, 1);
    };
  }, [enabled, count]);
}
