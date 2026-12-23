// Loaded only by the workload runner. Count SDK requests and returned documents,
// not cache misses, internal RPC retries, rules lookups or hosted billing.
import * as sdk from 'firebase/firestore';
export * from 'firebase/firestore';

const totals = {};
let phase;
export function measure(name) {
  phase = totals[name] ??= {
    gets: 0,
    queries: 0,
    rows: 0,
    empty: 0,
    counts: 0,
    writes: 0,
    deletes: 0,
  };
}
export function report() {
  const sum = {};
  for (const values of Object.values(totals)) {
    for (const [key, n] of Object.entries(values)) sum[key] = (sum[key] ?? 0) + n;
  }
  return { ...totals, total: sum };
}
function one(fn) {
  return async ref => {
    phase.gets++;
    return fn(ref);
  };
}
function many(fn) {
  return async ref => {
    const result = await fn(ref);
    phase.queries++;
    phase.rows += result.size;
    if (!result.size) phase.empty++;
    return result;
  };
}
export const getDoc = one(sdk.getDoc);
export const getDocFromServer = one(sdk.getDocFromServer);
export const getDocs = many(sdk.getDocs);
export const getDocsFromServer = many(sdk.getDocsFromServer);
export function getCountFromServer(...args) {
  phase.counts++;
  return sdk.getCountFromServer(...args);
}
export function setDoc(...args) {
  phase.writes++;
  return sdk.setDoc(...args);
}
export function updateDoc(...args) {
  phase.writes++;
  return sdk.updateDoc(...args);
}
export function deleteDoc(...args) {
  phase.deletes++;
  return sdk.deleteDoc(...args);
}

function instrument(writer) {
  for (const name of ['get', 'set', 'update', 'delete']) {
    if (!writer[name]) continue;
    const original = writer[name].bind(writer);
    writer[name] = (...args) => {
      phase[name === 'get' ? 'gets' : name === 'delete' ? 'deletes' : 'writes']++;
      return original(...args);
    };
  }
  return writer;
}
export function writeBatch(db) {
  return instrument(sdk.writeBatch(db));
}
export function runTransaction(db, action, options) {
  return sdk.runTransaction(db, tx => action(instrument(tx)), options);
}
