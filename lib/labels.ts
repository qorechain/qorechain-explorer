"use client";

/**
 * The visitor's own names for addresses. Kept in this browser only: never sent
 * to a server, and lost if the browser data is cleared.
 *
 * @file lib/labels.ts
 */

import { useCallback, useSyncExternalStore } from "react";

const KEY = "qore-explorer-labels";
export const MAX_LABELS = 50;
export type Labels = Record<string, string>;

const EMPTY: Labels = {};
let cachedRaw: string | null = null;
let cached: Labels = EMPTY;
const listeners = new Set<() => void>();

function read(): Labels {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch { /* storage blocked: no labels */ }
  if (raw === cachedRaw) return cached;
  cachedRaw = raw;
  try {
    const v = JSON.parse(raw ?? "{}") as Record<string, unknown>;
    cached = Object.fromEntries(
      Object.entries(v).filter((e): e is [string, string] => /^qor1[a-z0-9]{20,}$/.test(e[0]) && typeof e[1] === "string"),
    );
  } catch {
    cached = EMPTY;
  }
  return cached;
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  window.addEventListener("storage", fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", fn);
  };
}

export function useLabels() {
  const labels = useSyncExternalStore(subscribe, read, () => EMPTY);
  /** Empty name removes the entry. Returns false when it could not be saved. */
  const setLabel = useCallback((addr: string, name: string | null): boolean => {
    const next = { ...read() };
    if (name === null) delete next[addr];
    else {
      if (!(addr in next) && Object.keys(next).length >= MAX_LABELS) return false;
      next[addr] = name.trim().slice(0, 40) || "Saved address";
    }
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      return false;
    }
    listeners.forEach((l) => l());
    return true;
  }, []);
  return { labels, setLabel };
}
