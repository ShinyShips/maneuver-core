import { useSyncExternalStore } from 'react';

const MIN_SECONDS = 3;
const MAX_SECONDS = 10;
/** Longer paths play longer, so that robots move at about the same speed every time. */
const SECONDS_PER_FIELD_LENGTH = 5;

export interface PlaybackState {
  /** From 0, before the start, to 1. */
  progress: number;
  isPlaying: boolean;
}
export type AutoPlayback = ReturnType<typeof createAutoPlayback>;

/**
 * Plays every picked auto together. It is kept outside React, because it changes with every frame
 * and only the field and the slider need to follow.
 */
export function createAutoPlayback() {
  let state: PlaybackState = { progress: 0, isPlaying: false };
  let frame = 0;
  const listeners = new Set<() => void>();
  const set = (next: PlaybackState) => {
    if (next.progress === state.progress && next.isPlaying === state.isPlaying) return;
    state = next;
    listeners.forEach(listener => listener());
  };
  const halt = () => cancelAnimationFrame(frame);

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** `length` is the longest path's, in field lengths. At the end, it starts over. */
    play(length: number) {
      halt();
      const seconds = Math.min(
        MAX_SECONDS,
        Math.max(MIN_SECONDS, length * SECONDS_PER_FIELD_LENGTH)
      );
      const from = state.progress >= 1 ? 0 : state.progress;
      let startedAt: number | null = null;
      const step = (now: number) => {
        startedAt ??= now;
        const progress = Math.min(1, from + (now - startedAt) / 1000 / seconds);
        set({ progress, isPlaying: progress < 1 });
        if (progress < 1) frame = requestAnimationFrame(step);
      };
      set({ progress: from, isPlaying: true });
      frame = requestAnimationFrame(step);
    },
    pause() {
      halt();
      set({ ...state, isPlaying: false });
    },
    seek(progress: number) {
      halt();
      set({ progress: Math.min(1, Math.max(0, progress)), isPlaying: false });
    },
    /** Puts every robot back where it starts. */
    stop() {
      halt();
      set({ progress: 0, isPlaying: false });
    },
  };
}

export const useAutoPlayback = (playback: AutoPlayback): PlaybackState =>
  useSyncExternalStore(playback.subscribe, playback.getState);

/** How far along its own path a robot is. They all move at the same speed, so short ones wait. */
export const ownProgress = (progress: number, length: number, longest: number): number =>
  length > 0 ? Math.min(1, (progress * longest) / length) : 1;
