import { useState, useEffect } from 'react';

// Debounce hook is helpful, but avoiding save loops via refs is better as instructed.
// But we still need debounced values for UI responsiveness if we do standard auto-save.
export function useDebounce<T>(value: T, delay: number): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedValue(value);
    }, delay);

    return () => {
      clearTimeout(timer);
    };
  }, [value, delay]);

  return debouncedValue;
}
