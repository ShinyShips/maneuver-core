import type { SyncQueueStore } from '@/core/db/syncQueueStore';
import type { CanonicalDocumentQueueItem } from '../canonicalDocumentQueue';
import type { QueueHealth } from '../types';

export interface InMemorySyncQueueState {
  items: Map<string, CanonicalDocumentQueueItem>;
  health?: QueueHealth;
}

export const createInMemorySyncQueueState = (): InMemorySyncQueueState => ({ items: new Map() });

/** `currentState` lets one test act as several devices. Runs steps one at a time. */
export function createInMemorySyncQueueStore(
  currentState?: () => InMemorySyncQueueState
): SyncQueueStore {
  const ownState = createInMemorySyncQueueState();
  const selectState = currentState ?? (() => ownState);
  let current = ownState;
  const state = () => current;
  let last: Promise<unknown> = Promise.resolve();
  let callbacks: (() => void)[] = [];

  return {
    run(_mode, work) {
      const selected = selectState();
      const step = last.then(async () => {
        current = selected;
        const { items, health } = current;
        const before = { items: new Map(items), health };
        callbacks = [];
        try {
          const result = await work();
          callbacks.forEach(callback => callback());
          return result;
        } catch (error) {
          selected.items = before.items;
          selected.health = before.health;
          throw error;
        }
      });
      last = step.catch(() => undefined);
      return step;
    },
    afterSave: callback => void callbacks.push(callback),
    getAll: async () => structuredClone([...state().items.values()]),
    getMany: async ids => structuredClone(ids.map(id => state().items.get(id))),
    count: async () => state().items.size,
    async put(items) {
      for (const item of items) state().items.set(item.id, structuredClone(item));
    },
    async remove(ids) {
      for (const id of ids) state().items.delete(id);
    },
    async clear() {
      state().items.clear();
      state().health = undefined;
    },
    getHealth: async () => structuredClone(state().health),
    async putHealth(health) {
      state().health = structuredClone(health);
    },
  };
}
