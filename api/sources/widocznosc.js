// Widoczność źródeł (agent P). Źródło może być ograniczone do konta właściciela/administratora.
// Zmienna <ID>_VISIBILITY = all | owner, domyślnie `all`. Nieznana wartość → `owner` (zamknięte w razie wątpliwości).
//
// Zasada „fail closed”: źródło z widocznością `owner` zwraca wyniki TYLKO, gdy wywołujący przekaże
// `{ viewer }` z uprawnieniami właściciela/administratora. Wywołanie bez `viewer` (stary kod, moduł bez
// informacji o sesji) nie widzi źródła ograniczonego.

export const WIDOCZNOSCI = ['all', 'owner'];

/** Widoczność źródła o danym id ze środowiska (`<ID>_VISIBILITY`, np. KRAJOWE_VISIBILITY). */
export function widocznoscZrodla(id, env = process.env, domyslnie = 'all') {
  const nazwa = `${String(id).toUpperCase().replace(/[^A-Z0-9]/g, '_')}_VISIBILITY`;
  const v = env[nazwa];
  if (v == null || v === '') return domyslnie;
  const n = String(v).trim().toLowerCase();
  return WIDOCZNOSCI.includes(n) ? n : 'owner';
}

/**
 * Sesja serwera → widz. Fundament jednokontowy: sesja bez `user` = właściciel. Wielokontowy (A 2.0):
 * `session.user` z polami `owner`/`admin`. Brak sesji → null (nic ograniczonego).
 */
export function widzZSesji(session) {
  if (!session) return null;
  const u = session.user;
  if (u && typeof u === 'object') return { id: u.id ?? null, owner: u.owner === true || u.owner === 1, admin: u.admin === true || u.admin === 1 };
  if (session.userId !== undefined || session.accountId !== undefined) {
    return { id: session.userId ?? session.accountId, owner: session.owner === true, admin: session.admin === true || session.role === 'admin' };
  }
  return { id: 'wlasciciel', owner: true, admin: true };
}

export const uprzywilejowany = viewer => !!viewer && (viewer.owner === true || viewer.admin === true);

/** Czy widz może zobaczyć źródło o tej widoczności. */
export function widzi(widocznosc, viewer) {
  if (widocznosc === 'all') return true;
  return uprzywilejowany(viewer);
}

/**
 * Owija implementację źródła (search/byBarcode/get) sprawdzeniem widoczności. `widocznosc` to funkcja
 * (czytana przy każdym wywołaniu – zmiana zmiennej po restarcie procesu) albo stała.
 */
export function owinWidocznoscia(impl, widocznosc) {
  const wid = typeof widocznosc === 'function' ? widocznosc : () => widocznosc;
  const ok = o => widzi(wid(), o?.viewer);
  return {
    ...impl,
    widocznosc: () => wid(),
    widocznyDla: viewer => widzi(wid(), viewer),
    search: (q, o = {}) => (ok(o) ? impl.search(q, o) : []),
    byBarcode: (ean, o = {}) => (ok(o) ? impl.byBarcode(ean, o) : null),
    get: (id, o = {}) => (ok(o) ? impl.get(id, o) : null)
  };
}

/** Źródła widoczne dla widza (źródło bez `widocznyDla` = widoczne dla każdego zalogowanego). */
export const widoczneZrodla = (lista, viewer) => lista.filter(s => !s.widocznyDla || s.widocznyDla(viewer));
