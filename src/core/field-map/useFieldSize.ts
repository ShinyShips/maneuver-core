import { useLayoutEffect, useState, type RefObject } from 'react';

/** An element's size inside its border. Zero until it is on the page. */
export function useElementSize(ref: RefObject<HTMLElement>): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () =>
      setSize(previous => {
        const next = { width: element.clientWidth, height: element.clientHeight };
        return next.width === previous.width && next.height === previous.height ? previous : next;
      });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [ref]);

  return size;
}

/** The largest size with the field's own shape that fits in the container. */
export function useFieldSize(
  containerRef: RefObject<HTMLElement>,
  aspectRatio: number,
  /** Also stay within the container's height. Otherwise only the width counts. */
  fitHeight: boolean
): { width: number; height: number } {
  const container = useElementSize(containerRef);

  const width = fitHeight
    ? Math.min(container.width, container.height * aspectRatio)
    : container.width;
  return { width: Math.floor(width), height: Math.floor(width / aspectRatio) };
}
