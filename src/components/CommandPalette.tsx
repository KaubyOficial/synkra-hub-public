import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import Fuse from 'fuse.js'
import { useHubStore, selectAllLinks, selectSearchableTasks } from '../store/useHubStore.ts'
import { isPaused, labelOf, parentOf } from '../lib/grupos.ts'
import { LINK_ICON, TASK_META } from '../lib/format.ts'
import { ganchos } from '../lib/nuvem/ganchos.ts'
import { souPersonA } from '../lib/pessoa.ts'

interface Item {
  id: string
  kind: 'project' | 'link' | 'task' | 'tela'
  title: string
  sub: string
  icon: string
  action: () => void
}

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const data = useHubStore((s) => s.data)
  const olhar = ganchos.useOlhar()
  const enderecoDe = ganchos.useEnderecoDeLink()
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const items = useMemo<Item[]>(() => {
    const go = (path: string) => () => {
      navigate(path)
      onClose()
    }
    // EPIC 07 · 07.1: subprojeto é achado pelo nome dele e pelo do pai («sub» entra no índice do Fuse)
    const projects: Item[] = data.projects.map((p) => {
      const pai = parentOf(data.projects, p)
      const tags = p.tags.join(' · ') || 'projeto'
      return {
        id: `p:${p.id}`,
        kind: 'project',
        title: pai ? labelOf(p) : p.name,
        sub: pai ? `em ${pai.name} · ${tags}` : isPaused(p) ? `pausado · ${tags}` : tags,
        icon: pai ? '↳' : '◈',
        action: go(`/p/${p.id}`),
      }
    })
    const links: Item[] = selectAllLinks(data).map((l) => {
      const url = enderecoDe(l) // modo nuvem: o da tabela `links`; sem ele («») não se abre aba nenhuma
      return {
        id: `l:${l.id}`,
        kind: 'link',
        title: l.label,
        sub: url ? l.projectName : `${l.projectName} · link indisponível online`,
        icon: LINK_ICON[l.type],
        action: () => {
          if (url) window.open(url, '_blank', 'noopener')
          onClose()
        },
      }
    })
    const tasks: Item[] = selectSearchableTasks(data).map((t) => ({
      id: `t:${t.id}`,
      kind: 'task',
      title: t.title,
      sub: `${t.projectName} · ${TASK_META[t.status].label}`,
      icon: '📋',
      action: go(`/p/${t.projectId}`),
    }))
    // telas do autopilot (Épico 04 · 04.4): «Mapa» abre a visão global de todos os loops
    const telas: Item[] = [
      { id: 'tela:mapa', kind: 'tela', title: 'Mapa', sub: souPersonA(olhar) ? 'todos os loops · o que espera você' : 'todos os loops · o que espera cada um', icon: '🗺️', action: go('/mapa') },
    ]
    return [...telas, ...projects, ...links, ...tasks]
  }, [data, navigate, onClose, olhar, enderecoDe])

  const fuse = useMemo(
    () => new Fuse(items, { keys: ['title', 'sub'], threshold: 0.4, ignoreLocation: true }),
    [items],
  )

  const results = useMemo(() => {
    if (!q.trim()) {
      // sem busca: as telas + os projetos da grade (raiz, sem pausado); o resto aparece ao digitar
      const raiz = new Set(data.projects.filter((p) => !p.pai && !isPaused(p)).map((p) => `p:${p.id}`))
      return items.filter((i) => i.kind === 'tela' || raiz.has(i.id)).slice(0, 9)
    }
    return fuse
      .search(q)
      .slice(0, 12)
      .map((r) => r.item)
  }, [q, fuse, items, data.projects])

  useEffect(() => {
    if (open) {
      setQ('')
      setActive(0)
      setTimeout(() => inputRef.current?.focus(), 30)
    }
  }, [open])

  useEffect(() => setActive(0), [q])

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => Math.min(a + 1, results.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(a - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      results[active]?.action()
    } else if (e.key === 'Escape') {
      onClose()
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-[12vh]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            className="w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl"
            initial={{ opacity: 0, scale: 0.97, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 border-b border-border px-4">
              <span className="text-muted" aria-hidden>
                🔍
              </span>
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={onKey}
                placeholder="Buscar projetos, links, tasks…"
                className="w-full bg-transparent py-3.5 text-sm outline-none placeholder:text-muted"
                aria-label="Busca global"
              />
              <kbd className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] text-muted">esc</kbd>
            </div>
            <ul className="max-h-[50vh] overflow-y-auto p-2">
              {results.length === 0 && (
                <li className="px-3 py-6 text-center text-sm text-muted">Nada encontrado.</li>
              )}
              {results.map((item, i) => (
                <li key={item.id}>
                  <button
                    onMouseEnter={() => setActive(i)}
                    onClick={item.action}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm ${
                      i === active ? 'bg-accent-soft text-accent' : 'hover:bg-surface-2'
                    }`}
                  >
                    <span aria-hidden>{item.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{item.title}</span>
                      <span className="block truncate text-xs text-muted">{item.sub}</span>
                    </span>
                    <span className="text-[10px] uppercase text-muted">{item.kind}</span>
                  </button>
                </li>
              ))}
            </ul>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
