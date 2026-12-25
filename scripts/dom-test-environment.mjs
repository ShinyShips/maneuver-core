export function installDomGlobals(
  domInstance,
  { interactive = false, localStorage = false, platform } = {}
) {
  const { window } = domInstance;
  const globals = {
    window,
    document: window.document,
    Document: window.Document,
    DocumentFragment: window.DocumentFragment,
    navigator: window.navigator,
    Node: window.Node,
    Element: window.Element,
    SVGElement: window.SVGElement,
    SVGSVGElement: window.SVGSVGElement,
    ShadowRoot: window.ShadowRoot,
    DOMRect: window.DOMRect,
    HTMLElement: window.HTMLElement,
    HTMLAnchorElement: window.HTMLAnchorElement,
    HTMLButtonElement: window.HTMLButtonElement,
    HTMLInputElement: window.HTMLInputElement,
    HTMLSelectElement: window.HTMLSelectElement,
    File: window.File,
    Blob: window.Blob,
    Event: window.Event,
    CustomEvent: window.CustomEvent,
    MouseEvent: window.MouseEvent,
    KeyboardEvent: window.KeyboardEvent,
    MutationObserver: window.MutationObserver,
    AbortController: window.AbortController,
    AbortSignal: window.AbortSignal,
    getComputedStyle: window.getComputedStyle.bind(window),
    URL: window.URL,
    ...(localStorage ? { localStorage: window.localStorage } : {}),
  };

  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { configurable: true, value, writable: true });
  }

  if (platform !== undefined) {
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
    Object.defineProperty(window.navigator, 'platform', { configurable: true, value: platform });
  }
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', {
    configurable: true,
    value: true,
    writable: true,
  });
  window.requestAnimationFrame = callback => window.setTimeout(() => callback(Date.now()), 0);
  window.cancelAnimationFrame = timer => window.clearTimeout(timer);
  if (!interactive) return;
  window.matchMedia = () => ({
    matches: false,
    media: '',
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() {
      return false;
    },
  });
  window.HTMLElement.prototype.scrollIntoView = () => undefined;
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  window.HTMLElement.prototype.setPointerCapture = () => undefined;
  window.HTMLElement.prototype.releasePointerCapture = () => undefined;
}
