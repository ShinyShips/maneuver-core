/** Test stand-in for the archive a server-local recovery client writes snapshots to. */
export function createInMemorySnapshotStore() {
  const snapshots = new Map();
  const pending = new Map();
  return {
    pending,
    async stage(publication) {
      const { snapshot, event } = publication;
      const { datasetId } = snapshot.dataset;
      pending.set(`${datasetId}:${snapshot.snapshotId}`, publication);
      return { datasetId, snapshotId: snapshot.snapshotId, eventId: event.eventId };
    },
    async complete(receipt) {
      const key = `${receipt.datasetId}:${receipt.snapshotId}`;
      if (snapshots.has(key)) return;
      const publication = pending.get(key);
      if (publication?.event.eventId !== receipt.eventId) {
        throw new Error(`No pending snapshot matches receipt ${key}.`);
      }
      snapshots.set(key, publication.snapshot);
      pending.delete(key);
    },
    async listPending(datasetId) {
      return [...pending.values()].filter(
        ({ snapshot }) => snapshot.dataset.datasetId === datasetId
      );
    },
    async list(datasetId) {
      return [...snapshots.values()]
        .filter(snapshot => snapshot.dataset.datasetId === datasetId)
        .map(snapshot => ({
          snapshotId: snapshot.snapshotId,
          snapshotLabel: snapshot.snapshotLabel,
          createdAt: snapshot.createdAt,
          createdBy: snapshot.createdBy,
          datasetId,
          datasetDisplayName: snapshot.dataset.displayName,
          cursor: snapshot.cursor,
          documentCount: snapshot.documents.length,
        }));
    },
    async get(datasetId, snapshotId) {
      return snapshots.get(`${datasetId}:${snapshotId}`);
    },
  };
}
