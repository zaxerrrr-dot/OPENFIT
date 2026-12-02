// Powłoka: logowanie albo aplikacja; trasy → ekrany; zakładki z dolną nawigacją, strony „wepchnięte”
// (dodawanie, edytory, podstrony ustawień) bez niej – jak ekran treningu w Habcore Gym.
import { useEffect, useRef } from 'react'
import { useStore, needsOnboarding } from './store.js'
import { useRoute } from './lib/router.js'
import { TabBar, SyncBanner, Toast, UpdateBar } from './components/chrome.jsx'
import { BrandMark } from './components/Brand.jsx'
import Login from './views/Login.jsx'
import Today from './views/Today.jsx'
import Add from './views/Add.jsx'
import Assistant from './views/Assistant.jsx'
import Recipes, { RecipeEdit, CustomEdit } from './views/Recipes.jsx'
import Goals from './views/Goals.jsx'
import ProfileEdit, { Onboarding } from './views/Profile.jsx'
import History from './views/History.jsx'
import More, { ConnectGym, Health, AssistantSettings, Sources, Data, Account } from './views/More.jsx'
import Admin from './views/Admin.jsx'
import { ConnectAI, Consent } from './views/Connector.jsx'
import { today } from './lib/dates.js'
import { APP, gymEnabled, connectorEnabled } from './lib/config.js'
import { t, useLang } from './i18n/index.js'

function screen(parts, path, { gym, admin, mcp }) {
  const [a, b] = parts
  const query = new URLSearchParams(path.split('?')[1] || '')
  if (!a) return { tab: 'dzis', el: <Today /> }
  if (a === 'historia') return { tab: 'historia', el: <History /> }
  if (a === 'przepisy') return { tab: 'przepisy', el: <Recipes tab={b === 'wlasne' ? 'wlasne' : 'przepisy'} /> }
  if (a === 'wiecej' && !b) return { tab: 'wiecej', el: <More /> }
  if (a === 'wiecej') return { tab: 'wiecej', pushed: true, el: b === 'gym' && gym ? <ConnectGym /> : b === 'zdrowie' ? <Health /> : b === 'asystent' ? <AssistantSettings /> : b === 'zrodla' ? <Sources /> : b === 'dane' ? <Data /> : b === 'konto' ? <Account /> : b === 'admin' && admin ? <Admin /> : b === 'lacznik' && mcp ? <ConnectAI /> : <More /> }
  if (a === 'dodaj') return { tab: 'dzis', pushed: true, el: <Add key={b} meal={b} /> }
  if (a === 'asystent') return { tab: 'dzis', pushed: true, el: <Assistant meal={b} /> }
  if (a === 'cele') return { tab: 'wiecej', pushed: true, el: <Goals /> }
  if (a === 'profil') return { tab: 'wiecej', pushed: true, el: <ProfileEdit /> }
  if (a === 'przepis') return { tab: 'przepisy', pushed: true, el: <RecipeEdit key={b} id={b || 'nowy'} /> }
  if (a === 'produkt') return { tab: 'przepisy', pushed: true, el: <CustomEdit key={b} id={b || 'nowy'} query={query} /> }
  return { tab: 'dzis', el: <Today /> }
}

// Zmiana języka montuje drzewo od nowa (key) – każdy tekst czytany przez t() odświeża się bez subskrypcji w ekranach.
export default function App() { const lang = useLang(); return <Shell key={lang} /> }
function Shell() {
  const auth = useStore(s => s.auth)
  const { parts, path } = useRoute()
  const mainRef = useRef(null)
  useEffect(() => { useStore.getState().boot() }, [])
  useEffect(() => {
    const st = useStore.getState()
    const on = () => st.setOnline(true), off = () => st.setOnline(false)
    // powrót do aplikacji: synchronizacja i – po północy – przejście na nowy dzień
    let seen = today()
    const vis = () => { if (document.visibilityState !== 'visible') return; const t = today(); if (t !== seen) { if (useStore.getState().date === seen) st.setDate(t); seen = t } st.syncNow() }
    window.addEventListener('online', on); window.addEventListener('offline', off); document.addEventListener('visibilitychange', vis)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); document.removeEventListener('visibilitychange', vis) }
  }, [])
  const me = useStore(st => st.me)
  const s = screen(parts, path, { gym: gymEnabled(me), admin: !!(me && me.admin), mcp: connectorEnabled(me) })
  const consent = parts[0] === 'zgoda' ? parts[1] : null
  // ankieta na start: konto bez profilu i bez celu (nowe albo jeszcze nieustawione), dopóki jej nie przejdzie lub nie pominie
  const onboarding = useStore(needsOnboarding) && !consent
  useEffect(() => { window.scrollTo(0, 0); document.body.classList.toggle('no-tabbar', !!s.pushed || auth !== 'in' || !!consent || onboarding) }, [path, auth, s.pushed, onboarding])

  if (auth === 'boot') return <div className="boot" role="status" aria-label={t('common.boot', { app: APP.name })}><BrandMark size={72} /></div>
  if (auth === 'out') return <><UpdateBar /><Login intro={consent ? t('common.connectorLoginIntro') : null} /></>
  // zgoda OAuth: osobny ekran bez nawigacji aplikacji
  if (consent) return <><Consent id={consent} /><Toast /></>
  if (onboarding) return <><UpdateBar /><Onboarding /><Toast /></>
  return <>
    <a className="skip" href="#app" onClick={e => { e.preventDefault(); mainRef.current?.focus() }}>{t('common.skip')}</a>
    <UpdateBar />
    <SyncBanner />
    <main id="app" ref={mainRef} tabIndex={-1} className={s.pushed ? 'pushed' : ''}>{s.el}</main>
    <TabBar active={s.tab} />
    <Toast />
  </>
}
