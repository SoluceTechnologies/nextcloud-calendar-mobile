import { useSyncExternalStore } from 'react';

import type { CalendarEvent } from '@/types';
import { isPastEvent } from '../utils/eventAppearance';

const listeners = new Set<() => void>();
let currentTime = Date.now();
let interval: ReturnType<typeof setInterval> | null = null;

function tick() {
  currentTime = Date.now();
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  currentTime = Date.now();
  listeners.add(listener);
  if (interval === null) interval = setInterval(tick, 60_000);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && interval !== null) {
      clearInterval(interval);
      interval = null;
    }
  };
}

function snapshot() {
  if (listeners.size === 0) currentTime = Date.now();
  return currentTime;
}

export function useMinuteNow() {
  return useSyncExternalStore(subscribe, snapshot);
}

export function useMinutePast(event: Pick<CalendarEvent, 'dtend' | 'allDay'>) {
  return useSyncExternalStore(subscribe, () => isPastEvent(event, currentTime));
}

export function useMinuteSameDay(date: Date) {
  const year = date.getFullYear();
  const month = date.getMonth();
  const day = date.getDate();
  return useSyncExternalStore(subscribe, () => {
    const current = new Date(currentTime);
    return current.getFullYear() === year && current.getMonth() === month && current.getDate() === day;
  });
}
