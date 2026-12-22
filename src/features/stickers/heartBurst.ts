import type { StickerId } from './stickerCatalog';

/**
 * S22-C: finished work that surely earned hearts, for the flying hearts drawn over every screen (HeartBurstLayer).
 * `total` is the family's hearts after it; `sticker` one that these hearts just opened.
 */
export type HeartBurst = { earned: number; total: number; sticker?: StickerId };
type Listener = (burst: HeartBurst) => void;

const listeners = new Set<Listener>();

export function celebrateHearts(burst: HeartBurst) {
  // A drawing that fails must not take the finished work's message with it.
  for (const listener of [...listeners]) {
    try { listener(burst); } catch { /* nothing flies */ }
  }
}

/** Listens for celebrations; the returned function stops listening. */
export function onHeartBurst(listener: Listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
