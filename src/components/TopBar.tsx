import { NavLink } from 'react-router-dom'
import { useLocalStore } from '../store/useLocalStore.ts'
import { useHubStore } from '../store/useHubStore.ts'
import { MODO_NUVEM } from '../lib/modo.ts'

const NAV = [
  { to: '/', label: 'Início', icon: '◈', end: true },
  { to: '/board', label: 'Board', icon: '▦' },
  { to: '/mapa', label: 'Mapa', icon: '🗺️' },
  { to: '/links', label: 'Links', icon: '🔗' },
  { to: '/agentes', label: 'Agentes', icon: '🤖' },
  { to: '/pendencias', label: 'Pendências', icon: '📋' },
]

export function TopBar({ onOpenSearch, extra }: { onOpenSearch: () => void; extra?: React.ReactNode }) {
  const theme = useLocalStore((s) => s.theme)
  const toggleTheme = useLocalStore((s) => s.toggleTheme)
  const apiAvailable = useHubStore((s) => s.apiAvailable)

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-surface/80 px-3 backdrop-blur-md sm:gap-4 sm:px-4">
      <NavLink to="/" className="flex shrink-0 items-center gap-2 font-semibold">
        <span
          className="grid size-7 place-items-center rounded-lg text-white"
          style={{ background: 'linear-gradient(135deg, var(--color-accent), var(--color-cyan))' }}
        >
          S
        </span>
        <span className="hidden sm:inline">Synkra Hub</span>
      </NavLink>

      <nav className="flex min-w-0 items-center gap-0.5 overflow-x-auto sm:gap-1">
        {NAV.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            className={({ isActive }) =>
              `flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm transition-colors sm:px-3 ${
                isActive ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-surface-2 hover:text-text'
              }`
            }
          >
            <span aria-hidden>{n.icon}</span>
            <span className="hidden md:inline">{n.label}</span>
          </NavLink>
        ))}
      </nav>

      <button
        onClick={onOpenSearch}
        className="ml-auto flex shrink-0 items-center gap-2 rounded-lg border border-border bg-surface-2 px-2 py-1.5 text-sm text-muted transition-colors hover:text-text sm:px-3"
        title="Buscar (Ctrl/Cmd-K)"
      >
        <span aria-hidden>🔍</span>
        <span className="hidden sm:inline">Buscar…</span>
        <kbd className="hidden rounded bg-surface px-1.5 py-0.5 text-[10px] font-medium sm:inline">⌘K</kbd>
      </button>

      <span
        className="size-2 shrink-0 rounded-full"
        title={
          MODO_NUVEM
            ? 'Pedidos online ativos'
            : apiAvailable
              ? 'Write-back ativo (server.ts)'
              : 'Read-only (server.ts off)'
        }
        style={{ background: apiAvailable ? 'var(--color-st-active)' : 'var(--color-st-needs)' }}
      />

      <NavLink
        to="/settings"
        className="shrink-0 rounded-lg px-1.5 py-1.5 text-muted transition-colors hover:bg-surface-2 hover:text-text sm:px-2"
        title="Configurações"
      >
        ⚙️
      </NavLink>

      <button
        onClick={toggleTheme}
        className="shrink-0 rounded-lg px-1.5 py-1.5 text-muted transition-colors hover:bg-surface-2 hover:text-text sm:px-2"
        title="Alternar tema"
        aria-label="Alternar tema"
      >
        {theme === 'dark' ? '☀️' : '🌙'}
      </button>
      {extra}
    </header>
  )
}
