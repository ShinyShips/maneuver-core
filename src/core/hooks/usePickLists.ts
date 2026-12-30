import {
  addToHistory,
  isStarted,
  loadPickLists,
  PICK_LISTS_KEY,
  savePickLists,
  type PickListRecord,
} from '@/core/lib/pickListStorage';
import { useEffect, useRef, useState } from 'react';

/**
 * Holds the pick lists and alliances, saves every change on the device, and undoes them.
 * @param eventKey The selected event. New lists are for this one.
 */
export function usePickLists(eventKey: string) {
  const [state, setState] = useState(loadPickLists);
  const [isSaved, setIsSaved] = useState(true);
  /** What storage already holds, so that only looking saves nothing. */
  const stored = useRef(state);

  useEffect(() => {
    if (state === stored.current) return;
    try {
      savePickLists(state);
      stored.current = state;
      setIsSaved(true);
    } catch {
      setIsSaved(false);
    }
  }, [state]);

  // Another tab changed them, or cleared them.
  useEffect(() => {
    const reload = ({ key }: StorageEvent) => {
      if (key !== null && key !== PICK_LISTS_KEY) return;
      stored.current = loadPickLists();
      setState(stored.current);
    };
    window.addEventListener('storage', reload);
    return () => window.removeEventListener('storage', reload);
  }, []);

  /** Whatever is added first decides which event it's for. */
  const forEvent = (before: PickListRecord, after: PickListRecord): PickListRecord =>
    isStarted(before) ? after : { ...after, eventKey };

  return {
    record: state.record,
    /** False if the last change couldn't be saved. */
    isSaved,
    /** Makes a change that can be undone. `name` is what Undo says it takes back. */
    change: (name: string, update: (record: PickListRecord) => PickListRecord) =>
      setState(current => {
        const updated = update(current.record);
        if (addToHistory([], name, current.record, updated).length === 0) return current;
        const record = forEvent(current.record, updated);
        return { record, history: addToHistory(current.history, name, current.record, record) };
      }),
    /** Undo skips notes, because they are saved with every letter. */
    setNote: (team: number, note: string) =>
      setState(current => {
        const write = (before: PickListRecord['notes']) => {
          const notes = { ...before };
          if (note.trim()) notes[team] = note;
          else delete notes[team];
          return notes;
        };
        return {
          record: forEvent(current.record, {
            ...current.record,
            notes: write(current.record.notes),
          }),
          // Taking back received notes must not take back what was written since.
          history: current.history.map(change =>
            change.before.notes
              ? { ...change, before: { ...change.before, notes: write(change.before.notes) } }
              : change
          ),
        };
      }),
    /** Null if there is nothing to undo. */
    undoLabel: state.history.at(-1)?.label ?? null,
    undo: () =>
      setState(current => {
        const last = current.history.at(-1);
        if (!last) return current;
        return {
          record: { ...current.record, ...last.before },
          history: current.history.slice(0, -1),
        };
      }),
  };
}
