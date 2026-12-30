"use client";

import { useSyncExternalStore } from "react";

// Bu cihazda (localStorage) tutulan küçük liste: sayfa yenilense de durur,
// aynı cihazdaki diğer sekmelerle eşit kalır.
export interface LocalList<T> {
  get: () => T[];
  /** false: tarayıcı kaydetmedi (dolu ya da kapalı); liste değişmedi. */
  set: (next: T[]) => boolean;
  use: () => T[];
}

export function createLocalList<T>(key: string): LocalList<T> {
  const EMPTY: T[] = [];
  const listeners = new Set<() => void>();
  let raw: string | null = null;
  let value = EMPTY;

  const get = (): T[] => {
    let current: string | null = null;
    try {
      current = localStorage.getItem(key);
    } catch {
      return value;
    }
    if (current !== raw) {
      raw = current;
      try {
        const parsed: unknown = current ? JSON.parse(current) : EMPTY;
        value = Array.isArray(parsed) ? (parsed as T[]) : EMPTY;
      } catch {
        value = EMPTY;
      }
    }
    return value;
  };

  const set = (next: T[]): boolean => {
    try {
      if (next.length === 0) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(next));
    } catch {
      return false;
    }
    listeners.forEach((l) => l());
    return true;
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    window.addEventListener("storage", listener);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", listener);
    };
  };

  return { get, set, use: () => useSyncExternalStore(subscribe, get, () => EMPTY) };
}
