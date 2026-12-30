import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import { resetTestHarnessState } from '@/core/testing/fixtures';
import { resetOnlineState } from '@/core/testing/network';
import { configureStrategySnapshotBuilder } from '@/core/lib/strategySnapshotCache';
import { buildYearlyStrategySnapshot } from '@/game-template/strategySnapshotBuilder';

configureStrategySnapshotBuilder(buildYearlyStrategySnapshot);

function installBrowserMocks() {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });

  Object.defineProperty(window, 'scrollTo', {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });

  Object.defineProperty(window, 'alert', {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });

  Object.defineProperty(navigator, 'vibrate', {
    configurable: true,
    writable: true,
    value: vi.fn(() => true),
  });

  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    writable: true,
    value: {
      addEventListener: vi.fn(),
      register: vi.fn().mockResolvedValue({
        addEventListener: vi.fn(),
        waiting: null,
        installing: null,
      }),
      ready: Promise.resolve({
        addEventListener: vi.fn(),
        waiting: null,
        installing: null,
      }),
      controller: null,
    },
  });
}

installBrowserMocks();

// jsdom never finishes an animation, so a bottom sheet would wait forever to close. It also lets the
// last style win, so this one has to come after vaul's, which arrives with the component.
const withoutAnimations = document.createElement('style');
withoutAnimations.textContent = '[data-vaul-drawer], [data-vaul-overlay] { animation-name: none; }';
beforeEach(() => document.head.append(withoutAnimations));

// jsdom leaves these out. Bottom sheets use the first two to follow a finger.
HTMLElement.prototype.setPointerCapture ??= () => {};
const getComputedStyle = window.getComputedStyle.bind(window);
window.getComputedStyle = (...args) => {
  const style = getComputedStyle(...args);
  style.transform ||= 'none';
  return style;
};
File.prototype.text ??= function (this: File) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('The file could not be read'));
    reader.readAsText(this);
  });
};

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

class IntersectionObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
  readonly root = null;
  readonly rootMargin = '';
  readonly thresholds = [];
}

Object.defineProperty(window, 'ResizeObserver', {
  configurable: true,
  writable: true,
  value: ResizeObserverMock,
});

Object.defineProperty(window, 'IntersectionObserver', {
  configurable: true,
  writable: true,
  value: IntersectionObserverMock,
});

afterEach(async () => {
  cleanup();
  await resetTestHarnessState();
  resetOnlineState();
  vi.restoreAllMocks();
  installBrowserMocks();
});
