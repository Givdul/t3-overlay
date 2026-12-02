import { useLayoutEffect, useRef, useState } from "react";

/** The element's border-box height, kept current as it resizes. */
export function useBorderHeight(initial: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(initial);

  useLayoutEffect(() => {
    const element = ref.current;

    if (!element) return;

    const observer = new ResizeObserver(([entry]) => {
      const box = entry?.borderBoxSize[0];

      if (box) setHeight(box.blockSize);
    });

    observer.observe(element);

    return () => observer.disconnect();
  }, []);

  return { ref, height };
}
