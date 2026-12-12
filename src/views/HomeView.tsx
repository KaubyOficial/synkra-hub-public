import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { useHubStore, selectAllTasks, selectOverallProgress } from '../store/useHubStore.ts'
import { useLocalStore } from '../store/useLocalStore.ts'
import { ProjectCard } from '../components/ProjectCard.tsx'
import { ProgressBar } from '../components/ProgressBar.tsx'
import { dueState } from '../lib/format.ts'
import type { HubProject } from '../lib/types.ts'
import { gridRoots, gridSections, isPaused, openTaskCount, rolledTags } from '../lib/grupos.ts'
import { ContagensTabela, InboxBlock } from '../components/autopilot/Inbox.tsx'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { VencidaAcoes } from '../components/VencidaAcoes.tsx'
import { PendenciaDeCara } from '../components/PendenciaDeCara.tsx'
import { casaPausado } from '../lib/quadro.ts'
import { ganchos } from '../lib/nuvem/ganchos.ts'
import { souPersonA, PESSOA_B } from '../lib/pessoa.ts'

type Sort = 'recent' | 'progress' | 'name' | 'tasks'

function Widget({ label, value, accent, to }: { label: string; value: React.ReactNode; accent?: string; to?: string }) {
  const inner = (
    <div className="rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-[var(--shadow)] transition-colors hover:border-accent/50">
      <div className="text-2xl font-bold" style={{ color: accent }}>
        {value}
      </div>
      <div className="mt-0.5 text-xs text-muted">{label}</div>
    </div>
  )
  return to ? <Link to={to}>{inner}</Link> : inner
}

export function HomeView() {
  const data = useHubStore((s) => s.data)
  const density = useLocalStore((s) => s.density)
  const pendencias = useAutopilotStore((s) => s.pendencias)
  const apProjetos = useAutopilotStore((s) => s.estado?.projetos)
  const setDensity = useLocalStore((s) => s.setDensity)
  const [params] = useSearchParams()
  const [sort, setSort] = useState<Sort>('recent')
  const olhar = ganchos.useOlhar()
  // 08.5: os avisos de prazo, os lembretes e o «Se você só fizer 1 coisa» saem da memória e do PENDENCIAS.md DE ALEX: na
  // lista da Sam não aparecem (aparecem na do Alex e na «Empresa»). Hub local: sempre.
  const doPersonA = !olhar.nuvem || olhar.ver !== PESSOA_B

  const statusFilter = params.get('status')
  const tagFilter = params.get('tag')

  const allTasks = useMemo(() => selectAllTasks(data), [data])
  const overall = useMemo(() => selectOverallProgress(data), [data])
  const overdue = useMemo(
    () => allTasks.filter((t) => t.status !== 'done' && dueState(t.due) === 'overdue'),
    [allTasks],
  )
  const dueSoon = useMemo(
    () => allTasks.filter((t) => t.status !== 'done' && dueState(t.due) === 'soon'),
    [allTasks],
  )
  // EPIC 07: a grade tem só os projetos RAIZ; subprojeto vive dentro do pai, pausado fica na prateleira
  const roots = useMemo(() => gridRoots(data.projects), [data.projects])
  const liveRoots = useMemo(() => roots.filter((p) => !isPaused(p)), [roots])
  const activeCount = liveRoots.filter((p) => p.status === 'active').length
  const blockedCount = liveRoots.filter((p) => p.status === 'blocked').length

  const visible = useMemo(() => {
    // sem `?status=paused` o pausado nunca entra na lista (nem pelo filtro de tag)
    let list = statusFilter ? roots.filter((p) => p.status === statusFilter) : [...liveRoots]
    if (tagFilter) list = list.filter((p) => rolledTags(data.projects, p).includes(tagFilter))
    const cmp: Record<Sort, (a: HubProject, b: HubProject) => number> = {
      recent: (a, b) => b.lastTouched - a.lastTouched,
      progress: (a, b) => b.progress - a.progress,
      name: (a, b) => a.name.localeCompare(b.name),
      tasks: (a, b) => openTaskCount(data.projects, b) - openTaskCount(data.projects, a),
    }
    return list.sort(cmp[sort])
  }, [roots, liveRoots, data.projects, statusFilter, tagFilter, sort])

  const filtered = statusFilter || tagFilter
  // faixas do Início (sem filtro): negócios + Oficina · softwares · Máquina · [sem tipo] · prateleira de pausados
  const sections = useMemo(() => {
    const order = new Map(visible.map((p, i) => [p.id, i]))
    const pos = (p: HubProject) => order.get(p.id) ?? 0
    const s = gridSections([...roots].sort((a, b) => pos(a) - pos(b)))
    s.pausados = roots.filter(isPaused)
    return s
  }, [roots, visible])
  const gridCls =
    density === 'compact'
      ? 'grid-cols-2 md:grid-cols-3 xl:grid-cols-4'
      : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3'
  const card = (p: HubProject) => (
    <ProjectCard
      key={p.id}
      project={p}
      all={data.projects}
      compact={density === 'compact'}
      pendencias={pendencias?.por_projeto?.[p.id] ?? null}
    />
  )

  return (
    <div className="mx-auto max-w-[1400px] px-5 py-6">
      {!filtered && (
        <>
          {doPersonA && <PendenciaDeCara />}
          <InboxBlock />
          <ContagensTabela semPausados />
          <h1 className="mb-1 text-xl font-bold">Visão geral</h1>
          <p className="mb-4 text-sm text-muted">
            {souPersonA(olhar) ? 'Todos os seus projetos, em um só lugar.' : 'Todos os projetos da empresa, em um só lugar.'}
          </p>
          {!doPersonA && (
            <p className="mb-4 text-xs text-muted" data-testid="so-do-person_a">
              Os prazos das tarefas, os lembretes e o «o que importa agora» vêm da memória do Alex: aparecem na lista dele e na
              «Empresa».
            </p>
          )}

          <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <Widget label="Projetos" value={liveRoots.length} />
            <Widget label="Ativos" value={activeCount} accent="var(--color-st-active)" />
            <Widget label="Bloqueados" value={blockedCount} accent="var(--color-st-blocked)" to="/?status=blocked" />
            <Widget label="Tasks atrasadas" value={overdue.length} accent={overdue.length ? 'var(--color-st-blocked)' : undefined} to="/board?due=overdue" />
            <div className="col-span-2 rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-[var(--shadow)] sm:col-span-1">
              <div className="mb-2 text-xs text-muted">Progresso geral</div>
              <ProgressBar value={overall} showLabel />
            </div>
          </div>

          {doPersonA && (overdue.length > 0 || dueSoon.length > 0) && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="mb-6 rounded-[var(--radius-card)] border border-border bg-surface p-4"
            >
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-sm font-semibold">⏰ Próximas ações</h2>
                <Link to="/board" className="text-xs text-accent hover:underline">
                  ver board →
                </Link>
              </div>
              <ul className="space-y-1">
                {[...overdue, ...dueSoon].slice(0, 5).map((t) => (
                  <li key={t.id} className="flex flex-wrap items-center gap-x-2 text-sm">
                    <span
                      className="size-1.5 rounded-full"
                      style={{ background: dueState(t.due) === 'overdue' ? 'var(--color-st-blocked)' : 'var(--color-st-wip)' }}
                    />
                    <Link to={`/p/${t.projectId}`} className="min-w-0 flex-1 truncate hover:text-accent">
                      {t.title}
                    </Link>
                    <span className="shrink-0 text-xs text-muted">{t.projectName}</span>
                    {/* irmão do link, nunca dentro dele: botão dentro de <a> não pode */}
                    <VencidaAcoes task={t} className="mt-1 basis-full pl-3.5" />
                  </li>
                ))}
              </ul>
            </motion.div>
          )}

          {doPersonA && data.reminders.length > 0 && (
            <div
              className="relative mb-6 rounded-[var(--radius-card)] border border-border bg-surface p-4 transition-colors hover:border-accent/50"
              data-testid="lembretes"
            >
              <h2 className="mb-2 text-sm font-semibold">
                {/* o cartão inteiro é o alvo (::after cobre tudo); o ↳ de cada lembrete fica por cima e leva ao projeto */}
                <Link to="/pendencias" className="after:absolute after:inset-0 after:content-[''] hover:text-accent">
                  📌 Lembretes da memória
                </Link>
              </h2>
              <ul className="space-y-2">
                {data.reminders.map((r) => (
                  <li key={r.id} className="flex gap-2 text-sm text-muted">
                    {r.date && (
                      <span className="shrink-0 rounded bg-surface-2 px-1.5 py-0.5 text-xs tabular-nums">{r.date}</span>
                    )}
                    <span className="line-clamp-2">
                      {r.projectId && (
                        <Link
                          to={`/p/${r.projectId}`}
                          aria-label={`Abrir o projeto ${data.projects.find((p) => p.id === r.projectId)?.name ?? r.projectId}`}
                          className="relative z-10 mr-1 text-accent hover:underline"
                        >
                          ↳
                        </Link>
                      )}
                      {r.text.slice(0, 220)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold">
          {statusFilter ? `Status: ${statusFilter}` : tagFilter ? `#${tagFilter}` : 'Projetos'}
          <span className="ml-2 text-sm font-normal text-muted">{visible.length}</span>
        </h2>
        {filtered && (
          <Link to="/" className="text-xs text-accent hover:underline">
            limpar filtro
          </Link>
        )}
        <div className="ml-auto flex items-center gap-2">
          <label className="text-xs text-muted">Ordenar</label>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            className="rounded-lg border border-border bg-surface px-2 py-1 text-xs"
          >
            <option value="recent">Recentes</option>
            <option value="progress">Progresso</option>
            <option value="tasks">Tasks abertas</option>
            <option value="name">Nome</option>
          </select>
          <button
            onClick={() => setDensity(density === 'comfortable' ? 'compact' : 'comfortable')}
            className="rounded-lg border border-border bg-surface px-2 py-1 text-xs text-muted hover:text-text"
            title="Densidade"
          >
            {density === 'comfortable' ? '☰ confortável' : '≡ compacto'}
          </button>
        </div>
      </div>

      {filtered ? (
        <div className={`grid gap-3 ${gridCls}`}>{visible.map(card)}</div>
      ) : (
        <div className="space-y-8">
          <section aria-label="Negócios e Oficina" data-testid="faixa-negocios">
            <h3 className="mb-2 text-sm font-semibold text-muted">
              {sections.negocios.length} negócio{sections.negocios.length !== 1 ? 's' : ''}
              {sections.oficinas.length > 0 ? ' + Oficina' : ''}
            </h3>
            <div className={`grid gap-3 ${gridCls}`}>{[...sections.negocios, ...sections.oficinas].map(card)}</div>
          </section>

          {sections.softwares.length > 0 && (
            <section aria-label="Softwares paralelos" data-testid="faixa-softwares">
              <h3 className="mb-2 text-sm font-semibold text-muted">Softwares paralelos</h3>
              <div className={`grid gap-3 ${gridCls}`}>{sections.softwares.map(card)}</div>
            </section>
          )}

          {sections.maquina.length > 0 && (
            <section aria-label="Máquina" data-testid="faixa-maquina">
              <h3 className="mb-2 text-sm font-semibold text-muted">Máquina</h3>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
                {sections.maquina.map((p) => (
                  <ProjectCard key={p.id} project={p} all={data.projects} compact />
                ))}
              </div>
            </section>
          )}

          {sections.semTipo.length > 0 && (
            <section aria-label="Sem tipo" data-testid="faixa-sem-tipo">
              <h3 className="mb-2 text-sm font-semibold text-muted">
                Sem tipo <span className="font-normal">(adicione `tipo:` ou `pai:` no bloco hub:)</span>
              </h3>
              <div className={`grid gap-3 ${gridCls}`}>{sections.semTipo.map(card)}</div>
            </section>
          )}

          {sections.pausados.length > 0 && (
            <details data-testid="prateleira-pausados" className="rounded-[var(--radius-card)] border border-border bg-surface-2/40 p-3">
              <summary className="cursor-pointer text-sm font-semibold text-muted">
                Pausados ({sections.pausados.length})
                <span className="ml-2 font-normal">— fora do board e das contagens</span>
              </summary>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {sections.pausados.map((p) => {
                  // a nota e o doc de retomada que o autopilot guarda do projeto pausado (antes: card cinza à parte)
                  const ap = apProjetos?.find((a) => a.modo === 'pausado' && casaPausado(p.id, a.id))
                  const retomada = ap && (ap.nota || ap.doc_retomada)
                  return (
                    <div key={p.id} className="flex flex-col gap-1">
                      <ProjectCard project={p} all={data.projects} compact />
                      {retomada && (
                        <p className="px-1 text-xs text-muted" data-testid={`retomada-${p.id}`}>
                          {ap.nota}
                          {ap.doc_retomada && (
                            <>
                              {ap.nota ? ' · ' : ''}para retomar: <span className="font-mono">{ap.doc_retomada}</span>
                            </>
                          )}
                        </p>
                      )}
                    </div>
                  )
                })}
              </div>
            </details>
          )}
        </div>
      )}
      {visible.length === 0 && filtered && (
        <div className="py-16 text-center text-sm text-muted">Nenhum projeto com esse filtro.</div>
      )}
    </div>
  )
}
