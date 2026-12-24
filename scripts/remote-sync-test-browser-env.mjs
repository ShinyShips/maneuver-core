export class MemoryStorage {
  values = new Map();

  getItem(key) {
    return this.values.get(key) ?? null;
  }

  setItem(key, value) {
    this.values.set(key, value);
  }

  removeItem(key) {
    this.values.delete(key);
  }

  clear() {
    this.values.clear();
  }

  get length() {
    return this.values.size;
  }

  key(index) {
    return [...this.values.keys()][index] ?? null;
  }
}

export function installBrowserTestEnvironment(
  localStorage,
  { onLine = true, platform = 'RemoteSyncContract' } = {}
) {
  const eventListeners = new Map();
  const windowLike = {
    localStorage,
    addEventListener(type, listener) {
      const listeners = eventListeners.get(type) ?? new Set();
      listeners.add(listener);
      eventListeners.set(type, listeners);
    },
    removeEventListener(type, listener) {
      eventListeners.get(type)?.delete(listener);
    },
    dispatchEvent(event) {
      for (const listener of eventListeners.get(event.type) ?? []) {
        if (typeof listener === 'function') listener(event);
        else listener.handleEvent(event);
      }
      return !event.defaultPrevented;
    },
    matchMedia: () => ({ matches: true }),
  };

  Object.defineProperty(globalThis, 'window', { configurable: true, value: windowLike });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: localStorage });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine, platform },
  });

  if (!('CustomEvent' in globalThis)) {
    Object.defineProperty(globalThis, 'CustomEvent', {
      configurable: true,
      value: class CustomEvent {
        constructor(type, init = {}) {
          this.type = type;
          this.detail = init.detail;
        }
      },
    });
  }
}
