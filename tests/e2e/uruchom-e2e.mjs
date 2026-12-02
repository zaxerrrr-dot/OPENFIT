#!/usr/bin/env node
// Plan 10.3 – uruchamia E2E: buduje front (kopia w katalogu tymczasowym – cudze worktree tylko do odczytu),
// startuje API na atrapach + atrapę dostawcy AI, serwuje front z pośrednikiem /api na localhost i odpala
// scenariusze w kontenerze Playwright (Chromium + WebKit). Nic nie jest wystawiane poza 127.0.0.1.
//   node tests/e2e/uruchom-e2e.mjs                      # front z FIT_REPO/frontend
//   FIT_FRONT_ZRODLO=../inny-front/frontend …   # front z gałęzi C przed scaleniem
//   FIT_DIST=/ścieżka/dist …                            # gotowy build
//   FIT_PRZEGLADARKI=chromium …                         # jedna przeglądarka
//   FIT_E2E_PODSCIEZKA=0 …                              # bez nginx – front wprost na http://localhost:PORT/
// Domyślnie (adres https://fit.example.com/fit/): front pod https://localhost:PORT/fit/ za lokalnym
// nginx (kontener nginx:alpine, certyfikat samopodpisany), który imituje zewnętrzne proxy: zdejmuje /fit, dokłada
// X-Forwarded-Proto/Host/For/Prefix i X-Real-IP. API dostaje zmienne podścieżki (K.envPodsciezka).
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { K, REPO, TESTY } from '../lib/konfig.mjs'
import { uruchom } from '../lib/serwer.mjs'
import { atrapaAI } from '../lib/atrapa-ai.mjs'
import { serwujFront } from './statyczny.mjs'

const wolny = () => new Promise(r => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)) }) })
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hfit-e2e-'))
let dist = process.env.FIT_DIST
try {
  if (!dist) {
    const zr = process.env.FIT_FRONT_ZRODLO || path.join(REPO, 'frontend')
    const kopia = path.join(tmp, 'frontend')
    if (process.env.FIT_FRONT_GALAZ) {
      // Migawka z gałęzi (np. agent-C) – stabilna, niezależna od plików, które autor właśnie edytuje.
      const a = spawnSync('bash', ['-c', `git -C "${REPO}" archive "${process.env.FIT_FRONT_GALAZ}" frontend | tar -x -C "${tmp}"`])
      if (a.status) throw new Error('git archive ' + process.env.FIT_FRONT_GALAZ)
    } else spawnSync('rsync', ['-a', '--exclude', 'node_modules', '--exclude', 'dist', '--exclude', 'dist-mock', '--exclude', 'ios', zr + '/', kopia + '/'])
    const nm = process.env.FIT_FRONT_NODE_MODULES || path.join(zr, 'node_modules')
    if (fs.existsSync(nm)) fs.symlinkSync(nm, path.join(kopia, 'node_modules'))
    else { const i = spawnSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: kopia, stdio: 'inherit' }); if (i.status) throw new Error('npm ci frontu') }
    const b = spawnSync('npx', ['vite', 'build', '--outDir', path.join(tmp, 'dist')], { cwd: kopia, stdio: 'inherit', env: { ...process.env, VITE_MOCK: '' } })
    if (b.status) throw new Error('budowa frontu nie powiodła się')
    dist = path.join(tmp, 'dist')
  }
  const PODSCIEZKA = process.env.FIT_E2E_PODSCIEZKA !== '0'
  const webPort = await wolny()
  const frontPort = PODSCIEZKA ? await wolny() : webPort
  const origin = PODSCIEZKA ? `https://localhost:${webPort}` : `http://localhost:${webPort}`
  const AI = await atrapaAI()
  const S = await uruchom({ originy: [origin], env: { ANTHROPIC_BASE_URL: AI.url, FIT_ANTHROPIC_BASE_URL: AI.url, ANTHROPIC_API_KEY: 'sk-ant-test-klucz-atrapa-h-000000000000', ...(PODSCIEZKA ? { ...K.envPodsciezka, FIT_PUBLIC_URL: origin + '/fit/' } : {}) } })
  // Asystent włączony z kluczem-atrapą (jeśli F już jest).
  {
    const { klient } = await import('../lib/serwer.mjs'); const k = klient(S.url); await k.zaloguj(S.haslo)
    await k.req('PUT', '/api/assistant/config', { enabled: true, dailyLimit: 50 })
  }
  const F = await serwujFront({ dist, api: S.url, port: frontPort })
  let nginx = null
  if (PODSCIEZKA) {
    const kat = path.join(tmp, 'nginx'); fs.mkdirSync(kat)
    spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-keyout', path.join(kat, 'k.pem'), '-out', path.join(kat, 'c.pem')], { stdio: 'ignore' })
    fs.writeFileSync(path.join(kat, 'default.conf'), `server {
  listen 127.0.0.1:${webPort} ssl;
  ssl_certificate /e/c.pem; ssl_certificate_key /e/k.pem;
  location = / { return 404; }
  location = /fit { return 301 /fit/; }
  location /fit/ {
    proxy_pass http://127.0.0.1:${frontPort}/;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Prefix /fit;
  }
}
`)
    fs.chmodSync(kat, 0o755); for (const f of fs.readdirSync(kat)) fs.chmodSync(path.join(kat, f), 0o644)
    const n = spawnSync('docker', ['run', '-d', '--rm', '--network', 'host', '--name', `hfit-e2e-nginx-${process.pid}`, '-v', `${kat}:/e:ro`, '-v', `${path.join(kat, 'default.conf')}:/etc/nginx/conf.d/default.conf:ro`, 'nginx:alpine'], { encoding: 'utf8' })
    if (n.status) throw new Error('nginx: ' + n.stderr)
    nginx = `hfit-e2e-nginx-${process.pid}`
    await new Promise(r => setTimeout(r, 1500))
  }
  const wyniki = K.wyniki; fs.mkdirSync(wyniki, { recursive: true })
  // Asynchronicznie: front i atrapa AI działają w TYM procesie – spawnSync zablokowałby im pętlę zdarzeń.
  const r = await new Promise(res => { const c = spawn('docker', ['run', '--rm', '--network', 'host', '--ipc', 'host', '--init',
    '-v', `${TESTY}:/t:ro`, '-v', `${wyniki}:/w`, '-v', `${K.playwright}:/pw/node_modules:ro`,
    '-e', `FIT_WEB_URL=${origin}${PODSCIEZKA ? '/fit' : ''}`, '-e', `FIT_GYM_TESTY=${K.gymTesty ? 1 : 0}`, '-e', `FIT_HASLO=${S.haslo}`, '-e', 'FIT_WYNIKI=/w', '-e', 'FIT_PLAYWRIGHT_MODUL=/pw/node_modules/playwright',
    '-e', `FIT_PRZEGLADARKI=${process.env.FIT_PRZEGLADARKI || 'chromium,webkit'}`,
    '--user', `${process.getuid()}:${process.getgid()}`, '-e', 'HOME=/tmp',
    K.obrazPlaywright, 'node', '/t/e2e/scenariusze.mjs'], { stdio: 'inherit' }); const t = setTimeout(() => c.kill(), 30 * 60e3); c.on('close', status => { clearTimeout(t); res({ status }) }) })
  if (nginx) spawnSync('docker', ['rm', '-f', nginx], { stdio: 'ignore' })
  await F.stop(); await S.stop(); await AI.stop()
  process.exitCode = r.status ?? 1
} finally { fs.rmSync(tmp, { recursive: true, force: true }) }
