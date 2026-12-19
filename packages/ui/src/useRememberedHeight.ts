import { useEffect, useRef, useState } from "react";

import { editorHeightKey, readStoredEditorHeight, shouldStoreEditorHeight } from "@lmaa/shared";

export function useRememberedHeight<T extends HTMLElement = HTMLDivElement>(
  id: string | undefined,
  enabled = true,
) {
  const key = enabled ? editorHeightKey(id) : null;
  const wrapper = useRef<T>(null);
  const [initialHeight] = useState(() => {
    if (!key || typeof window === "undefined") return null;
    try {
      return readStoredEditorHeight(window.localStorage.getItem(key));
    } catch {
      return null;
    }
  });

  useEffect(() => {
    const element = wrapper.current;
    if (!key || !element || typeof ResizeObserver === "undefined") return;

    // CSS height includes padding and borders. Measuring content alone shrinks
    // the field on every reload. Ignore initial layout and width-only changes.
    let height = element.offsetHeight;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function flush() {
      if (!key || timer === undefined) return;
      clearTimeout(timer);
      timer = undefined;
      try {
        if (shouldStoreEditorHeight(height, window.localStorage.getItem(key))) {
          window.localStorage.setItem(key, String(height));
        }
      } catch {
        // Resizing still works when browser storage is unavailable.
      }
    }
    const observer = new ResizeObserver(() => {
      const next = element.offsetHeight;
      if (!next || next === height) return;
      height = next;
      clearTimeout(timer);
      timer = setTimeout(flush, 200);
    });
    observer.observe(element, { box: "border-box" });
    window.addEventListener("pagehide", flush);
    return () => {
      observer.disconnect();
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [key]);

  return { initialHeight, wrapper };
}
