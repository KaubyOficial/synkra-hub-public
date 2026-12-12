import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import Fuse from 'fuse.js'
import { useHubStore, selectAllLinks, selectSearchableTasks } from '../store/useHubStore.ts'
import { parentOf } from '../lib/grupos.ts'
import { ProjectCard } from '../components/ProjectCard.tsx'
import { LinkRow } from '../components/LinkRow.tsx'
import { TaskList } from '../components/TaskList.tsx'

/** Página de resultados unificada (S6.3) — acessível via /search?q=… */
export default function SearchView() {
  const data = useHubStore((s) => s.data)
  const [params] = useSearchParams()
  const q = params.get('q') ?? ''

  const { projects, links, tasks } = useMemo(() => {
    if (!q.trim()) return { projects: [], links: [], tasks: [] }
    // subprojeto é achado pelo nome dele (name/rotulo) e pelo do pai (paiNome)
    const comPai = data.projects.map((p) => ({ p, paiNome: parentOf(data.projects, p)?.name ?? '' }))
    const pf = new Fuse(comPai, {
      keys: ['p.name', 'p.rotulo', 'paiNome', 'p.description', 'p.tags'],
      threshold: 0.4,
    })
    const lf = new Fuse(selectAllLinks(data), { keys: ['label', 'projectName', 'paiName'], threshold: 0.4 })
    const tf = new Fuse(selectSearchableTasks(data), { keys: ['title', 'projectName', 'sub'], threshold: 0.4 })
    return {
      projects: pf.search(q).map((r) => r.item.p),
      links: lf.search(q).map((r) => r.item),
      tasks: tf.search(q).map((r) => r.item),
    }
  }, [q, data])

  return (
    <div className="mx-auto max-w-[1100px] px-5 py-6">
      <h1 className="mb-4 text-xl font-bold">
        Busca: <span className="text-accent">{q}</span>
      </h1>
      {!q.trim() && <p className="text-muted">Use ⌘K para buscar rapidamente.</p>}

      {projects.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-sm font-semibold text-muted">Projetos ({projects.length})</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {projects.map((p) => (
              <ProjectCard key={p.id} project={p} all={data.projects} />
            ))}
          </div>
        </section>
      )}

      {tasks.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-sm font-semibold text-muted">Tasks ({tasks.length})</h2>
          <TaskList tasks={tasks} showProject />
        </section>
      )}

      {links.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-sm font-semibold text-muted">Links ({links.length})</h2>
          <div className="space-y-2">
            {links.map((l) => (
              <LinkRow key={l.id} link={l} showProject />
            ))}
          </div>
        </section>
      )}

      {q.trim() && projects.length + tasks.length + links.length === 0 && (
        <p className="text-muted">Nada encontrado para “{q}”.</p>
      )}

      <Link to="/" className="text-sm text-accent hover:underline">
        ← início
      </Link>
    </div>
  )
}
