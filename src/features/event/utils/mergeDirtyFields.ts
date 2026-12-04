import type { CalendarEvent, CreateEventInput } from '@/types';



/**
 * Fields the edit form can carry, shared by CreateEventInput and the parsed
 * server event. Dates ride along as strings for comparison.
 */
const MERGEABLE_FIELDS = [
  'summary',
  'description',
  'location',
  'geo',
  'attendees',
  'alarms',
  'transp',
  'status',
  'allDay',
  'dtstart',
  'dtend',
] as const;

type MergeableKey = (typeof MERGEABLE_FIELDS)[number];

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null && b == null) return true;
  try {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  } catch {
    return false;
  }
}

/**
 * Three-way field merge for edit saves.
 *
 * The form submits every field, so a naive save writes the whole draft over
 * the server resource — silently reverting any concurrent edit, including in
 * fields the user never touched (lost-update one step later, on retry after
 * a 412). For each field: if the form value differs from the snapshot the
 * form was loaded from, the user edited it and their value wins; otherwise
 * the freshly fetched server value wins, so concurrent edits in untouched
 * fields survive the save.
 *
 * False positives in the change detection (a field reported dirty although
 * merely re-serialized) degrade to the pre-merge behavior for that field —
 * never worse. False negatives cannot happen: JSON comparison of identical
 * values is stable.
 */
export function mergeDirtyFields(
  input: CreateEventInput,
  snapshot: CalendarEvent,
  server: Partial<CalendarEvent>,
): CreateEventInput {
  const merged: CreateEventInput = { ...input };
  for (const key of MERGEABLE_FIELDS) {
    const inputValue = (input as Record<MergeableKey, unknown>)[key];
    const snapshotValue = (snapshot as Record<MergeableKey, unknown>)[key];
    const serverValue = (server as Record<MergeableKey, unknown>)[key];
    const untouched = inputValue === undefined || sameValue(inputValue, snapshotValue);
    if (untouched && serverValue !== undefined) {
      (merged as Record<MergeableKey, unknown>)[key] = serverValue;
    }
  }
  return merged;
}
