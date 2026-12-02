import { useLayoutEffect, useRef, useState } from "react";

import type { RoundedBox } from "./rounded-rect-contour";

/** Wait after the last resize before the decoration is laid out again, in milliseconds. */
const RESIZE_SETTLE_MS = 120;

/**
 * Measures the box a decoration surrounds and follows later resizes once they
 * settle, so a window being dragged wider does not rebuild thousands of needle
 * strokes on every frame.
 *
 * The ref goes on a decoration layer that covers its parent exactly
 * (`absolute inset-0`). The size is that layer's, and the corner radius is the
 * parent's, which is the box the visitor sees.
 *
 * @returns A ref for the layer, and the box once measured, `null` before the first measurement.
 */
export function useSettledBox() {
  const ref = useRef<SVGSVGElement>(null);
  const [box, setBox] = useState<RoundedBox | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    const parent = element?.parentElement;
    if (!element || !parent) return;
    const measure = () => {
      const width = Math.round(element.clientWidth);
      const height = Math.round(element.clientHeight);
      const radius = Number.parseFloat(getComputedStyle(parent).borderTopLeftRadius) || 0;
      setBox((previous) =>
        previous &&
        previous.width === width &&
        previous.height === height &&
        previous.radius === radius
          ? previous
          : { width, height, radius },
      );
    };
    measure();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(measure, RESIZE_SETTLE_MS);
    });
    observer.observe(element);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, []);
  return { ref, box };
}
