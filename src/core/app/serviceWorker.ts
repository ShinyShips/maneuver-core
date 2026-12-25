export interface ServiceWorkerBootstrapEnvironment {
  mode: 'production' | 'development' | 'test';
  path?: string;
  window?: Pick<Window, 'addEventListener' | 'dispatchEvent'>;
  navigator?: Navigator;
  console?: Pick<Console, 'error'>;
}

export function registerProductionServiceWorker({
  mode,
  path = '/sw.js',
  window: currentWindow = window,
  navigator: currentNavigator = navigator,
  console: currentConsole = console,
}: ServiceWorkerBootstrapEnvironment): void {
  if (mode !== 'production' || !('serviceWorker' in currentNavigator)) {
    return;
  }

  currentWindow.addEventListener('load', () => {
    currentNavigator.serviceWorker.register(path).catch(error => {
      currentConsole.error('SW registration failed:', error);
    });
  });
}

/** Reload only the tab that accepted the update, once its new worker controls navigation. */
export function watchForAppUpdates(
  container: ServiceWorkerContainer,
  notify: (accept: (() => void) | null) => void,
  reload: () => void,
  events?: Window
): () => void {
  const listeners = new AbortController();
  const { signal } = listeners;
  let offered: ServiceWorker | null = null;
  let applying = false;

  function onControlChange() {
    offered = null;
    notify(null);
    if (applying) {
      applying = false;
      reload();
    }
  }

  function offer(worker: ServiceWorker) {
    if (applying || offered === worker || worker === container.controller) return;
    offered = worker;
    notify(() => {
      if (applying || offered !== worker) return;
      applying = true;
      worker.postMessage({ type: 'SKIP_WAITING' });
    });
  }

  container.addEventListener('controllerchange', onControlChange, { signal });
  events?.addEventListener(
    'sw-update-available',
    event => {
      const worker = (event as CustomEvent<{ waiting: ServiceWorker }>).detail?.waiting;
      if (worker) offer(worker);
    },
    { signal }
  );
  events?.addEventListener(
    'sw-update-installed',
    () => {
      if (!applying) {
        offered = null;
        notify(null);
      }
    },
    { signal }
  );

  void container.ready.then(registration => {
    if (signal.aborted) return;
    const checkWaiting = () => {
      if (container.controller && registration.waiting?.state === 'installed') {
        offer(registration.waiting);
      }
    };
    const trackInstallation = () => {
      registration.installing?.addEventListener('statechange', checkWaiting, { signal });
      checkWaiting();
    };
    registration.addEventListener('updatefound', trackInstallation, { signal });
    trackInstallation();
  });
  return () => listeners.abort();
}
