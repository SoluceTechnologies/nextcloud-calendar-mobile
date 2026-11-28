function encodeForImportRoute(fileUri: string): string {
  return encodeURIComponent(encodeURIComponent(fileUri));
}

export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  if (!path) return '/';

  if (path.startsWith('content://') || (path.startsWith('file://') && /\.ics$/i.test(path))) {
    return `/event/import?uri=${encodeForImportRoute(path)}`;
  }

  if (path.startsWith('file://')) return '/';

  return path;
}
