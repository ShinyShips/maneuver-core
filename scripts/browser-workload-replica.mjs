// Browser-local ports for one isolated, in-memory match-scouting replica per async task.
import { AsyncLocalStorage } from 'node:async_hooks';
const context = new AsyncLocalStorage();
export const withReplica = (replica, task) => context.run(replica, task);
const current = () => context.getStore();
export const loadRemoteSyncConnection = () => current().connection;
export const loadSyncCursor = () => current().cursor;
export const loadSyncCursorEpoch = () => 0;
export const saveSyncCursor = (_, cursor) => {
  current().cursor = cursor;
};
export const canonicalDocumentQueue = {
  list: ({ documentType }) =>
    current().queue.filter(item => !documentType || item.documentType === documentType),
  markAttempted() {},
  acknowledgeUnchanged(items) {
    current().queue = current().queue.filter(item => !items.includes(item));
  },
  acknowledge(ids) {
    current().queue = current().queue.filter(item => !ids.includes(item.id));
  },
  getHealth: () => ({ pendingWrites: current().queue.length }),
  setHealth() {},
};
export const db = { scoutingData: { get: id => current().records.get(id) } };
export function applyRemoteScoutingEntryIfNewer(entry) {
  current().records.set(entry.id, entry);
  return true;
}
export function applyRemoteScoutingEntryChanges(changes) {
  for (const change of changes) {
    if (change.operation === 'delete') current().records.delete(change.documentId);
    else applyRemoteScoutingEntryIfNewer(change.entry);
  }
}
export const sameQueuedWrite = (left, right) => left === right;
export async function applyPreservingPendingEdit(connection, document, cursor, apply) {
  if (current().queue.length) throw new Error('Workload expects drained queues before restore.');
  await apply();
  return true;
}
export function submitPreservedEdits() {}
export function markRemoteSyncDocumentsSynced() {}
export function rememberAppliedDocument() {}
export function preservePostRejoinRecoveryData() {}
export function disconnectRemoteSyncDeviceIfRevoked() {}
export function getScoutProfileSyncPort() {
  return {};
}
export function createScoutRemoteSyncClientForConnection() {
  throw new Error('Expected emulator client');
}
