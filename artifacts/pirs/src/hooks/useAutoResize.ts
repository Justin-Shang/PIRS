import { useEffect, RefObject } from 'react';

/**
 * Automatically resizes a textarea to fit its content.
 *
 * The element starts at its natural single-row height and grows with content
 * up to `maxHeight` pixels, after which it scrolls instead.
 *
 * @param ref      - Ref pointing to the textarea element.
 * @param value    - The textarea's current value (used as the dependency that
 *                   triggers a resize).
 * @param maxHeight - Maximum height in pixels before scrolling kicks in.
 *                    Defaults to 120 (~6 lines at 20px line-height).
 */
export function useAutoResize(
  ref: RefObject<HTMLTextAreaElement | null>,
  value: string,
  maxHeight = 120,
) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (value === '') {
      // Reset to single-row height so a remounted bubble never inherits a stale height.
      el.style.height = '';
      el.style.overflowY = 'hidden';
      return;
    }
    el.style.height = 'auto';
    const capped = Math.min(el.scrollHeight, maxHeight);
    el.style.height = `${capped}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }, [ref, value, maxHeight]);
}
