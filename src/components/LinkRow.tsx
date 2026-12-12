import { useState } from 'react'
import type { HubLink } from '../lib/types.ts'
import { LINK_ICON } from '../lib/format.ts'
import { ganchos } from '../lib/nuvem/ganchos.ts'
import { useLocalStore } from '../store/useLocalStore.ts'

export function LinkRow({ link: linkDoDado, showProject = false }: { link: HubLink; showProject?: boolean }) {
  // modo nuvem: o endereço vem da tabela `links` (o dado chega com url ""); no hub local é o do próprio dado
  const enderecoDe = ganchos.useEnderecoDeLink()
  const link: HubLink = { ...linkDoDado, url: enderecoDe(linkDoDado) }
  const [copied, setCopied] = useState(false)
  const pinned = useLocalStore((s) => s.pinnedLinks.includes(link.id))
  const togglePin = useLocalStore((s) => s.togglePin)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.url)
      setCopied(true)
      setTimeout(() => setCopied(false), 1200)
    } catch {
      /* clipboard indisponível */
    }
  }

  // Modo nuvem: o snapshot nunca leva URL (docs/nuvem/08-respostas.md §4); sem linha em `links` o link fica «indisponível online».
  const semUrl = !link.url.trim()

  return (
    <div className="group flex items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2 transition-colors hover:border-accent/50">
      <span className="text-lg" aria-hidden>
        {LINK_ICON[link.type]}
      </span>
      {semUrl ? (
        <span className="min-w-0 flex-1 truncate text-sm font-medium" data-testid="link-indisponivel">
          {link.label}
          {showProject && <span className="ml-2 text-xs text-muted">· {link.projectName}</span>}
          <span className="ml-2 text-xs font-normal text-muted">link indisponível online</span>
        </span>
      ) : (
        <a
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          className="min-w-0 flex-1 truncate text-sm font-medium hover:text-accent"
          title={link.url}
        >
          {link.label}
          {showProject && <span className="ml-2 text-xs text-muted">· {link.projectName}</span>}
        </a>
      )}
      <button
        onClick={togglePin.bind(null, link.id)}
        className={`text-sm transition-opacity ${pinned ? 'opacity-100' : 'opacity-0 group-hover:opacity-60 hover:!opacity-100'}`}
        title={pinned ? 'Desafixar' : 'Fixar favorito'}
        aria-label={pinned ? 'Desafixar' : 'Fixar favorito'}
      >
        {pinned ? '📌' : '📍'}
      </button>
      {!semUrl && (
        <button
          onClick={copy}
          className="rounded-md px-2 py-1 text-xs text-muted opacity-0 transition hover:bg-surface-2 hover:text-text group-hover:opacity-100"
          title="Copiar URL"
        >
          {copied ? '✓ copiado' : 'copiar'}
        </button>
      )}
    </div>
  )
}
