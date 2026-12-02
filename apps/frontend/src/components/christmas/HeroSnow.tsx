import { useEffect, useRef } from "react";

import { runSnowfall } from "./run-snowfall";

/** Media query of a visitor who asked for less motion; for them no snow falls. */
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * Light snow falling over the hero photo, behind the hero's text and search,
 * that settles on the hero's bottom edge and slowly piles up there.
 *
 * It is one canvas over the hero (`absolute inset-0`) that ignores the pointer
 * and is hidden from assistive technology. The bank starts bare on every page
 * view. Under reduced motion the canvas stays empty.
 */
export default function HeroSnow() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || window.matchMedia(REDUCED_MOTION_QUERY).matches) return;
    return runSnowfall(canvas);
  }, []);
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}
