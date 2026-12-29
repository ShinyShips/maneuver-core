import {
  loadPickLists,
  pickListKey,
  savePickLists,
  type PickListRecord,
  type SavedPickLists,
} from '@/core/lib/pickListStorage';
import { useEffect, useRef, useState } from 'react';

const MAX_UNDO = 20;

interface EventPickLists extends SavedPickLists {
  eventKey: string;
}

const load = (eventKey: string): EventPickLists => ({ eventKey, ...loadPickLists(eventKey) });

/** The parts of the record that differ, as they were before. */
const changedParts = (before: PickListRecord, after: PickListRecord): Partial<PickListRecord> =>
  Object.fromEntries(
    Object.entries(before).filter(([part, value]) => after[part as keyof PickListRecord] !== value)
  );

/** Holds one event's pick lists and alliances, saves every change on the device, and undoes them. */
export function usePickLists(eventKey: string) {
  const [state, setState] = useState(() => load(eventKey));
  const [isSaved, setIsSaved] = useState(true);
  /** What storage already holds, so that only looking at an event saves nothing. */
  const stored = useRef(state);

  if (state.eventKey !== eventKey) {
    const loaded = load(eventKey);
    stored.current = loaded;
    setState(loaded);
  }

  useEffect(() => {
    if (state === stored.current) return;
    const { eventKey: event, record, history } = state;
    try {
      savePickLists(event, { record, history });
      stored.current = state;
      setIsSaved(true);
    } catch {
      setIsSaved(false);
    }
  }, [state]);

  // Another tab changed this event, or cleared it.
  useEffect(() => {
    const reload = ({ key }: StorageEvent) => {
      if (key !== null && key !== pickListKey(eventKey)) return;
      stored.current = load(eventKey);
      setState(stored.current);
    };
    window.addEventListener('storage', reload);
    return () => window.removeEventListener('storage', reload);
  }, [eventKey]);

  return {
    record: state.record,
    /** False if the last change couldn't be saved. */
    isSaved,
    /** Makes a change that can be undone. `label` is what Undo says it takes back. */
    change: (label: string, update: (record: PickListRecord) => PickListRecord) =>
      setState(current => {
        const record = update(current.record);
        const before = changedParts(current.record, record);
        if (Object.keys(before).length === 0) return current;
        return {
          ...current,
          record,
          history: [...current.history, { label, before }].slice(-MAX_UNDO),
        };
      }),
    /** Undo skips notes, because they are saved with every letter. */
    setNote: (team: number, note: string) =>
      setState(current => {
        const notes = { ...current.record.notes };
        if (note.trim()) notes[team] = note;
        else delete notes[team];
        return { ...current, record: { ...current.record, notes } };
      }),
    /** Null if there is nothing to undo. */
    undoLabel: state.history.at(-1)?.label ?? null,
    undo: () =>
      setState(current => {
        const last = current.history.at(-1);
        if (!last) return current;
        return {
          ...current,
          record: { ...current.record, ...last.before },
          history: current.history.slice(0, -1),
        };
      }),
  };
}
