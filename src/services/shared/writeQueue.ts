const chains = new Map<string, Promise<unknown>>();

/**
 * Sérialise les écritures read-modify-write sur une même ressource CalDAV.
 *
 * Deux commits différés (fenêtre d'undo) peuvent cibler la même série avant
 * que le premier n'ait fini : chacun relit la série d'origine et la dernière
 * écriture écrase les modifications de la première. En chaînant les opérations
 * par clé (compte + href), la seconde relit l'état produit par la première.
 *
 * Les erreurs d'une opération n'interrompent pas la chaîne : chaque appelant
 * gère la sienne.
 */
export async function enqueueForResource<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  chains.set(key, next);
  try {
    return await next;
  } finally {
    if (chains.get(key) === next) chains.delete(key);
  }
}
