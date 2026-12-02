// Opcjonalne (decyzja właściciela 2.12: Habcore FIT BEZ połączenia z Habcore Gym, INTEGRATION_ENABLED=0).
// Uruchamiane tylko z FIT_GYM_TESTY=1 – wtedy serwer testowy dostaje INTEGRATION_ENABLED=1. Właściwe testy: parowanie.impl.mjs.
import test from 'node:test'
import { K } from '../lib/konfig.mjs'

if (K.gymTesty) await import('./parowanie.impl.mjs')
else test('integracja z Habcore Gym (parowanie) – pominięta; FIT_GYM_TESTY=1 włącza', { skip: true }, () => {})
