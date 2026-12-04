import { useCallback, useEffect, useState } from 'react';

import {
  IcsImportError,
  assignMissingUids,
  parseIcsToEvents,
  readIcsUri,
  sanitizeIcs,
} from '@/features/event/utils/icsImport';
import type { CalendarEvent } from '@/types';

export type IcsImportErrorKey = 'fileError' | 'parseError' | 'fileTooLarge';

export interface UseImportIcsResult {
  loading: boolean;
  error: IcsImportErrorKey | null;
  events: CalendarEvent[];
  originalIcs: string;
  reload: () => void;
}

export function useImportIcs(uri: string | undefined): UseImportIcsResult {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<IcsImportErrorKey | null>(null);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [originalIcs, setOriginalIcs] = useState('');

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
    } catch (error) {
      setError(error instanceof IcsImportError && error.code === 'tooLarge' ? 'fileTooLarge' : 'fileError');
      setLoading(false);
      return;
    }

    try {
      const withUids = assignMissingUids(sanitized);
      setEvents(parseIcsToEvents(withUids));
      setOriginalIcs(withUids);
    } catch {
      setError('parseError');
    }
    setLoading(false);
  }, [uri]);

  useEffect(() => {
    void load();
  }, [load]);

  return { loading, error, events, originalIcs, reload: load };
}
