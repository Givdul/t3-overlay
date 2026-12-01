import { useCallback, useEffect, useRef, useState } from "react";

/** How long a copy button shows its check after a copy. */
const CONFIRM_MS = 1200;

/** Copies text to the clipboard; `copied` stays true briefly after each copy, for the button's check. */
export function useCopied() {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = useCallback((text: string) => {
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(true);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setCopied(false), CONFIRM_MS);
      })
      .catch(() => undefined);
  }, []);

  return { copied, copy };
}
