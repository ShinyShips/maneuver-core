import type { Panel } from '@/core/components/PickListComponents/panels';
import { useEffect, useRef, useState, type MouseEvent } from 'react';

/** From here on, panels fit beside the rest of the page. */
const DOCKED_WIDTH = 1024;
/** Other things move under the finger after a tap, so a double tap would press one of those too. */
const DOUBLE_TAP_MS = 350;

/** Which panel is open on the Pick Lists page, and whether it's beside the page or a sheet. */
export function usePanels(first: () => Panel | null = () => null) {
  const [panel, setPanel] = useState(first);
  // A sheet that was closed keeps its contents while it slides away.
  const [lastPanel, setLastPanel] = useState(panel);
  if (panel && panel !== lastPanel) setLastPanel(panel);

  /** Put this on the page, whose width decides. The app's side menu takes up room. */
  const pageRef = useRef<HTMLDivElement>(null);
  const [isDocked, setIsDocked] = useState(false);
  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    const observer = new ResizeObserver(() => setIsDocked(page.clientWidth >= DOCKED_WIDTH));
    observer.observe(page);
    return () => observer.disconnect();
  }, []);

  const lastTap = useRef(0);
  const markTap = () => {
    lastTap.current = Date.now();
  };
  return {
    pageRef,
    isDocked,
    /** What to draw. It can be a sheet that is on its way out. */
    shown: panel ?? (isDocked ? null : lastPanel),
    frame: { isDocked, isOpen: panel !== null, onClose: () => setPanel(null) },
    setPanel,
    /** Opens a panel with buttons that could be under the finger. */
    show: (next: Panel) => {
      markTap();
      setPanel(next);
    },
    /** Call when a tap moves other things under the finger. */
    markTap,
    /** `detail` is 0 for the keyboard, which can't tap twice by accident. */
    isDoubleTap: (event: MouseEvent) =>
      event.detail > 0 && Date.now() - lastTap.current < DOUBLE_TAP_MS,
  };
}

export type Panels = ReturnType<typeof usePanels>;
