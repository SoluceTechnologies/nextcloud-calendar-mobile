// Shared types for the search-token feature, extracted so that searchSyntax
// (parsing helpers) and searchModel (the reducer) can both depend on them
// without depending on each other — breaking the madge cycle.

export type FilterKey = 'calendar' | 'attendee' | 'date' | 'title' | 'location' | 'description';
export type Token = { id: string; key: FilterKey; value: string; label: string; color?: string };
export type Segment = { kind: 'token'; token: Token } | { kind: 'text'; text: string };
export type SearchModel = { segments: Segment[]; input: string; pending: FilterKey | null; selectedId: string | null };
export type Resolved = { value: string; label: string; color?: string };
export type Resolve = (key: FilterKey, raw: string) => Resolved | null;
