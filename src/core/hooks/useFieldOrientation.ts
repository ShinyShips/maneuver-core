import { useCallback, useEffect, useState } from 'react';

const STORAGE_KEY = 'fieldRotation';
const CHANGED_EVENT = 'maneuver:field-rotation-changed';

const load = () => typeof window !== 'undefined' && localStorage.getItem(STORAGE_KEY) === 'true';

/** Which way up this person wants the field. Shared by every page and tab on the device. */
export function useFieldOrientation() {
  const [isRotated, setIsRotated] = useState(load);

  useEffect(() => {
    const refresh = () => setIsRotated(load());
    window.addEventListener('storage', refresh);
    window.addEventListener(CHANGED_EVENT, refresh);
    return () => {
      window.removeEventListener('storage', refresh);
      window.removeEventListener(CHANGED_EVENT, refresh);
    };
  }, []);

  const toggleRotated = useCallback(() => {
    localStorage.setItem(STORAGE_KEY, String(!load()));
    window.dispatchEvent(new Event(CHANGED_EVENT));
  }, []);

  return { isRotated, toggleRotated };
}
