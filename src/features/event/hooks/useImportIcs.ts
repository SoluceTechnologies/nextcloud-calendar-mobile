import { useCallback, useEffect, useState } from 'react';

import {
  assignMissingUids,
  detachLoneOccurrences,
  parseIcsToEvents,
  readIcsUri,
  sanitizeIcs,
  splitIcsByUid,
} from '@/features/event/utils/icsImport';
import type { CalendarEvent } from '@/types';

export type IcsImportErrorKey = 'fileError' | 'parseError';

export interface UseImportIcsResult {
  loading: boolean;
  error: IcsImportErrorKey | null;
  events: CalendarEvent[];
  originalIcs: string;
  icsByUid: Map<string, string>;
  reload: () => void;
}

export function useImportIcs(uri: string | undefined): UseImportIcsResult {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<IcsImportErrorKey | null>(null);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [originalIcs, setOriginalIcs] = useState('');
  const [icsByUid, setIcsByUid] = useState(new Map<string, string>());

  const load = useCallback(async () => {
    if (!uri) {
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);

    let sanitized: string;
    try {
      sanitized = sanitizeIcs(await readIcsUri(uri));
    } catch {
      setError('fileError');
      setLoading(false);
      return;
    }

    try {
      const importable = detachLoneOccurrences(assignMissingUids(sanitized));
      setEvents(parseIcsToEvents(importable));
      setOriginalIcs(importable);
      setIcsByUid(splitIcsByUid(importable));
    } catch {
      setError('parseError');
    }
    setLoading(false);
  }, [uri]);

  useEffect(() => {
    void load();
  }, [load]);

  return { loading, error, events, originalIcs, icsByUid, reload: load };
}
