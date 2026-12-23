import { describe, expect, it, vi } from 'vitest';
import { registerProductionServiceWorker, watchForAppUpdates } from './serviceWorker';

it('reloads once after the accepted worker takes control, even if activation is delayed', async () => {
  const worker = Object.assign(new EventTarget(), { postMessage: vi.fn(), state: 'installed' });
  const registration = Object.assign(new EventTarget(), {
    waiting: worker as typeof worker | null,
    installing: null,
  });
  const container = Object.assign(new EventTarget(), {
    ready: Promise.resolve(registration),
    controller: {},
  });
  const reload = vi.fn();
  const notify = vi.fn();
  const start = () =>
    watchForAppUpdates(container as unknown as ServiceWorkerContainer, notify, reload);
  start()(); // Strict Mode unmounts the first effect before ready resolves.
  const stop = start();
  await container.ready;
  expect(notify).toHaveBeenCalledTimes(1);
  const accept = notify.mock.calls[0]![0];
  accept();
  accept();
  expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' });
  expect(reload).not.toHaveBeenCalled();
  registration.waiting = null;
  container.controller = worker;
  container.dispatchEvent(new Event('controllerchange'));
  container.dispatchEvent(new Event('controllerchange'));
  expect(reload).toHaveBeenCalledTimes(1);
  stop();
});

it('dismisses an update accepted in another tab without reloading this tab', async () => {
  const worker = Object.assign(new EventTarget(), { state: 'installing' });
  const registration = Object.assign(new EventTarget(), {
    waiting: null as typeof worker | null,
    installing: worker,
  });
  const container = Object.assign(new EventTarget(), {
    ready: Promise.resolve(registration),
    controller: {},
  });
  const notify = vi.fn();
  const reload = vi.fn();
  const stop = watchForAppUpdates(container as unknown as ServiceWorkerContainer, notify, reload);
  await container.ready;
  expect(notify).not.toHaveBeenCalled();
  registration.waiting = worker;
  worker.state = 'installed';
  worker.dispatchEvent(new Event('statechange'));
  expect(notify).toHaveBeenCalledWith(expect.any(Function));
  container.controller = worker;
  container.dispatchEvent(new Event('controllerchange'));
  expect(notify).toHaveBeenLastCalledWith(null);
  expect(reload).not.toHaveBeenCalled();
  stop();
});

describe('registerProductionServiceWorker', () => {
  it('registers the service worker after the window load event in production', async () => {
    let onLoad: (() => void | Promise<void>) | undefined;
    const register = vi.fn().mockResolvedValue({} satisfies Partial<ServiceWorkerRegistration>);

    registerProductionServiceWorker({
      mode: 'production',
      path: '/sw.js',
      window: {
        addEventListener: vi.fn((event: string, callback: () => void | Promise<void>) => {
          if (event === 'load') {
            onLoad = callback;
          }
        }),
        dispatchEvent: vi.fn(),
      } as unknown as Window,
      navigator: {
        serviceWorker: {
          register,
        },
      } as unknown as Navigator,
      console: {
        error: vi.fn(),
      } as unknown as Console,
    });

    expect(onLoad).toBeTypeOf('function');

    await onLoad?.();

    expect(register).toHaveBeenCalledWith('/sw.js');
  });
});
