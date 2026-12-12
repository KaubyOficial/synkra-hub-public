import { Suspense, lazy, useEffect, useState } from 'react'
import { Route, Routes } from 'react-router-dom'
import { TopBar } from './components/TopBar.tsx'
import { Rail } from './components/Rail.tsx'
import { StaleBanner } from './components/StaleBanner.tsx'
import { CommandPalette } from './components/CommandPalette.tsx'
import { useLocalStore } from './store/useLocalStore.ts'
import { useHubStore } from './store/useHubStore.ts'
import { useAutopilotStore } from './store/useAutopilotStore.ts'
import { AutopilotBanner } from './components/autopilot/Banner.tsx'
import { HomeView } from './views/HomeView.tsx'
import { MODO_NUVEM } from './lib/modo.ts'

const ProjectDetail = lazy(() => import('./views/ProjectDetail.tsx'))
const BoardView = lazy(() => import('./views/BoardView.tsx'))
const LinksView = lazy(() => import('./views/LinksView.tsx'))
const SearchView = lazy(() => import('./views/SearchView.tsx'))
const SettingsView = lazy(() => import('./views/SettingsView.tsx'))
const ItemView = lazy(() => import('./views/ItemView.tsx'))
const AgentesView = lazy(() => import('./views/AgentesView.tsx'))
const PendenciasView = lazy(() => import('./views/PendenciasView.tsx'))
const AutopilotProjetoView = lazy(() => import('./views/AutopilotProjetoView.tsx'))
const GlobalView = lazy(() => import('./views/GlobalView.tsx'))

function Loading() {
  return <div className="p-10 text-center text-sm text-muted">carregando…</div>
}

/**
 * `faixa` e `barra` só existem no modo nuvem (a raiz de `src/nuvem/Raiz.tsx` os passa): no lugar da faixa do
 * daemon local e um botão «Sair» na barra do alto. Sem eles, o hub local de sempre.
 */
export default function App({ faixa, barra }: { faixa?: React.ReactNode; barra?: React.ReactNode } = {}) {
  const theme = useLocalStore((s) => s.theme)
  const load = useHubStore((s) => s.load)
  const carregarAutopilot = useAutopilotStore((s) => s.carregar)
  const ligarSSE = useAutopilotStore((s) => s.ligarSSE)
  const [paletteOpen, setPaletteOpen] = useState(false)

  // Aplica o tema no <html> e tenta conectar à API de write-back.
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
  }, [theme])

  useEffect(() => {
    load()
  }, [load])

  // Épico 03: o estado do autopilot (API 5296) + o SSE que mantém o inbox vivo sem recarregar.
  useEffect(() => {
    void carregarAutopilot()
    const desligar = ligarSSE()
    // Modo nuvem: quem atualiza é o ciclo de 20 s (src/lib/nuvem/ciclo.ts), só quando algo mudou
    const relogio = MODO_NUVEM ? null : setInterval(() => void carregarAutopilot(), 60_000)
    return () => {
      desligar()
      if (relogio) clearInterval(relogio)
    }
  }, [carregarAutopilot, ligarSSE])

  // Atalho global Cmd/Ctrl-K.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((o) => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="flex h-full flex-col">
      <TopBar onOpenSearch={() => setPaletteOpen(true)} extra={barra} />
      <StaleBanner />
      {faixa ?? <AutopilotBanner />}
      <div className="flex min-h-0 flex-1">
        <Rail />
        <main className="min-w-0 flex-1 overflow-y-auto">
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="/" element={<HomeView />} />
              <Route path="/p/:id" element={<ProjectDetail />} />
              <Route path="/board" element={<BoardView />} />
              <Route path="/links" element={<LinksView />} />
              <Route path="/search" element={<SearchView />} />
              <Route path="/settings" element={<SettingsView />} />
              <Route path="/a/:projeto" element={<AutopilotProjetoView />} />
              <Route path="/a/:projeto/:item" element={<ItemView />} />
              <Route path="/mapa" element={<GlobalView />} />
              <Route path="/agentes" element={<AgentesView />} />
              <Route path="/pendencias" element={<PendenciasView />} />
              <Route path="*" element={<HomeView />} />
            </Routes>
          </Suspense>
        </main>
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  )
}
