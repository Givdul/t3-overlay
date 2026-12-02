import { useEffect, useRef } from "react";

/** Hover delays before a **Latched** sidebar expands out of its notch, and before it folds back. */
const HOVER_ENTER_MS = 80;
const HOVER_LEAVE_MS = 300;

/** Tells main when the pointer settles on or off the sidebar, which expands or collapses a latched one. */
export function useSidebarHover() {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hovered = useRef(false);

  const settle = (next: boolean, delay: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (hovered.current === next) return;
      hovered.current = next;
      window.overlay.sidebarHover(next);
    }, delay);
  };

  useEffect(() => () => clearTimeout(timer.current), []);

  // Hiding the overlay with its hotkey sends no pointerleave, and the sidebar should come back collapsed.
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) settle(false, 0);
    };

    document.addEventListener("visibilitychange", onVisibility);

    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  return { onPointerEnter: () => settle(true, HOVER_ENTER_MS), onPointerLeave: () => settle(false, HOVER_LEAVE_MS) };
}
