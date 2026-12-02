/* Klient Claude: oficjalne SDK `@anthropic-ai/sdk` albo atrapa (nagrane odpowiedzi).
 *
 * Obie wersje mają ten sam kształt: `{ kind, create(params) → Promise<Message> }`, więc
 * parse-meal.js nie wie, z którą rozmawia. Klucz trafia wyłącznie do konstruktora SDK – nie jest
 * logowany, zwracany ani zapisywany.
 *
 * SDK ładowane leniwie: testy i tryb atrapy działają także bez zainstalowanej paczki.
 */
import { createFixtureClient } from './fixture.js';

// Odmowa (stop_reason "refusal") → serwer sam ponawia na modelu zapasowym wybranym wg kategorii.
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
export const TIMEOUT_MS = 90_000;

let Anthropic = null;
async function sdk() {
  if (!Anthropic) Anthropic = (await import('@anthropic-ai/sdk')).default;
  return Anthropic;
}

/** @returns {Promise<{kind: string, create: Function, calls?: object[]} | null>} */
export async function createClaudeClient({ apiKey, fixture = false, fetch } = {}) {
  if (fixture) return createFixtureClient();
  if (!apiKey) return null;
  const Sdk = await sdk();
  // `fetch` tylko w testach: atrapa HTTP pod prawdziwym SDK (żadnego ruchu do sieci).
  const client = new Sdk({ apiKey, maxRetries: 2, timeout: TIMEOUT_MS, ...(fetch ? { fetch } : {}) });
  return {
    kind: 'anthropic',
    create: params => client.beta.messages.create({ ...params, betas: [FALLBACK_BETA], fallbacks: 'default' })
  };
}

/** Błąd SDK → kod błędu aplikacji. Treści błędu nie przekazujemy dalej (może cytować zapytanie). */
export function classifyError(err) {
  const A = Anthropic;
  if (!A) return 'wewnetrzny';
  if (err instanceof A.AuthenticationError || err instanceof A.PermissionDeniedError) return 'klucz';
  if (err instanceof A.RateLimitError) return 'przeciazenie';
  if (err instanceof A.BadRequestError) return 'zadanie';
  if (err instanceof A.APIConnectionTimeoutError) return 'czas';
  if (err instanceof A.APIConnectionError) return 'polaczenie';
  if (err instanceof A.InternalServerError) return 'przeciazenie';
  if (err instanceof A.APIError) return 'dostawca';
  return 'wewnetrzny';
}
