import { useEffect, useState, type RefObject } from 'react';

/** The largest size with the field's own shape that fits in the container. */
export function useFieldSize(
  containerRef: RefObject<HTMLElement>,
  aspectRatio: number,
  /** Also stay within the container's height. Otherwise only the width counts. */
  fitHeight: boolean
): { width: number; height: number } {
  const [container, setContainer] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const measure = () =>
      setContainer(previous => {
        const next = { width: element.clientWidth, height: element.clientHeight };
        return next.width === previous.width && next.height === previous.height ? previous : next;
      });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [containerRef, fitHeight]);

  const width = fitHeight
    ? Math.min(container.width, container.height * aspectRatio)
    : container.width;
  return { width: Math.floor(width), height: Math.floor(width / aspectRatio) };
}
