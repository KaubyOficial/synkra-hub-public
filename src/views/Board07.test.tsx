import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useHubStore } from '../store/useHubStore.ts'
import BoardView from './BoardView.tsx'
import { TaskList } from '../components/TaskList.tsx'
import { VencidaAcoes } from '../components/VencidaAcoes.tsx'
import { diasVencida, rotuloVencida } from '../lib/format.ts'
import { DONE_PAGE, clampTitulo, recentDone, TITULO_MAX } from '../lib/board.ts'
import { fixture, tk } from '../test/hubFixtures.ts'
import type { HubData, HubTask } from '../lib/types.ts'

/** EPIC 07 · 07.10 (board leve) e 07.3 (rótulo «venceu há N dias» + botões). Hora congelada em 04/11/2026. */

const AGORA = new Date('2026-11-04T12:00:00')

/** Fixture + 45 tasks feitas no `narracao` + 1 feita no `demo-site` (arquivo mexido mais recentemente). */
function comMuitosFeitos(): HubData {
  const d = fixture()
  const feitas = Array.from({ length: 45 }, (_, i) => tk('narracao', 'Narração', i + 10, { title: `feita ${i}`, status: 'done' }))
  d.projects = d.projects.map((p) => {
    if (p.id === 'garden') return { ...p, lastTouched: 5_000 }
    if (p.id === 'narracao') return { ...p, lastTouched: 1_000, tasks: [...p.tasks, ...feitas] }
    if (p.id === 'demo-site') return { ...p, lastTouched: 9_000, tasks: [...p.tasks, tk('demo-site', 'Garden Shop', 9, { title: 'feita do Loja', status: 'done' })] }
    return p
  })
  return d
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(AGORA)
  useHubStore.setState({ data: comMuitosFeitos(), apiAvailable: false })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const board = (url = '/board') =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <BoardView />
    </MemoryRouter>,
  )

const feitos = () => screen.queryAllByText(/^feita /).map((e) => e.textContent)

describe('Board leve (07.10) — coluna «Feito»', () => {
  it('vem fechada: só o número «Feito · N», nenhum card feito no DOM', () => {
    board()
    const toggle = screen.getByTestId('feito-toggle')
    // 45 + 1 do Loja + 1 «Cartazes 01-07» do Garden
    expect(toggle.textContent).toContain('Feito · 47')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(feitos()).toHaveLength(0)
    expect(screen.queryByText('Cartazes 01-07')).toBeNull()
    expect(screen.queryByTestId('feito-mais')).toBeNull()
    // as outras colunas continuam normais
    expect(screen.getByText('Religar o agendador')).toBeTruthy()
  })

  it('clicar abre as 20 mais recentes + «mais 20»; cada «mais 20» soma 20; o último lote some o botão', () => {
    board()
    fireEvent.click(screen.getByTestId('feito-toggle'))
    expect(screen.getByTestId('feito-toggle').getAttribute('aria-expanded')).toBe('true')
    const col = screen.getByTestId('coluna-done')
    expect(within(col).getAllByTestId(/^card-task-/)).toHaveLength(DONE_PAGE)
    expect(screen.getByTestId('feito-mais').textContent).toContain('mais 20')
    expect(screen.getByTestId('feito-mais').textContent).toContain('27 restam')

    fireEvent.click(screen.getByTestId('feito-mais'))
    expect(within(col).getAllByTestId(/^card-task-/)).toHaveLength(40)
    fireEvent.click(screen.getByTestId('feito-mais'))
    expect(within(col).getAllByTestId(/^card-task-/)).toHaveLength(47)
    expect(screen.queryByTestId('feito-mais')).toBeNull()

    // clicar de novo fecha e zera a paginação
    fireEvent.click(screen.getByTestId('feito-toggle'))
    expect(within(col).queryAllByTestId(/^card-task-/)).toHaveLength(0)
    fireEvent.click(screen.getByTestId('feito-toggle'))
    expect(within(col).getAllByTestId(/^card-task-/)).toHaveLength(DONE_PAGE)
  })

  it('«mais recentes» = projeto de arquivo mais recente primeiro, depois a task mais abaixo no bloco', () => {
    const d = useHubStore.getState().data
    const ordem = recentDone(d.projects.flatMap((p) => p.tasks), d.projects).map((t) => t.title)
    // mtime dos arquivos: Loja 9000 > Garden 5000 > Narração 1000
    expect(ordem.slice(0, 5)).toEqual(['feita do Loja', 'Cartazes 01-07', 'feita 44', 'feita 43', 'feita 42'])
    expect(ordem.at(-1)).toBe('feita 0') // dentro do projeto: índice maior no bloco = mais novo
  })

  it('filtro que esvazia a coluna mostra «Feito · 0»', () => {
    board('/board?blocked=1')
    expect(screen.getByTestId('feito-toggle').textContent).toContain('Feito · 0')
  })
})

describe('Board leve (07.10) — pausados, rótulo do filho, título longo', () => {
  it('pausados continuam fora (tasks do CANAL-KAPPA não aparecem nem contam em «Feito»)', () => {
    board()
    expect(screen.queryByText('pendência parada A')).toBeNull()
    expect(screen.queryByText('pendência parada B')).toBeNull()
    expect(screen.queryAllByRole('option').map((o) => o.textContent)).not.toContain('CANAL-KAPPA')
  })

  it('card de subprojeto mostra «Pai › rótulo do filho»; task com `sub` mostra «Projeto › sub»', () => {
    board()
    const card = screen.getByTestId('card-task-demo-site:task:0')
    expect(within(card).getByTestId('card-origem').textContent).toBe('Garden › Loja')
    const sub = screen.getByTestId('card-task-garden:task:1')
    expect(within(sub).getByTestId('card-origem').textContent).toBe('Garden › Workshop 2')
    const propria = screen.getByTestId('card-task-garden:task:2')
    expect(within(propria).getByTestId('card-origem').textContent).toBe('Garden')
  })

  it('título gigante (diário) é cortado no card e o texto inteiro fica no hover', () => {
    const longo = 'Diário de bordo '.repeat(1300) // ~20 mil caracteres
    const d = useHubStore.getState().data
    useHubStore.setState({
      data: { ...d, projects: d.projects.map((p) => (p.id === 'demo-fin' ? { ...p, tasks: [tk('demo-fin', 'DEMO-FIN', 0, { title: longo })] } : p)) },
    })
    board()
    const card = screen.getByTestId('card-task-demo-fin:task:0')
    const titulo = card.querySelector('[title]') as HTMLElement
    expect(titulo.getAttribute('title')).toBe(longo)
    expect(titulo.className).toContain('line-clamp-3')
    expect(titulo.textContent!.length).toBeLessThanOrEqual(TITULO_MAX + 1)
    expect(titulo.textContent!.endsWith('…')).toBe(true)
    expect(clampTitulo('curto')).toBe('curto')
  })
})

describe('«venceu há N dias» (07.3) — rótulo', () => {
  it('só passa de 14 dias; conta dias de calendário; futuro, hoje e sem due não têm rótulo', () => {
    expect(diasVencida('2026-11-04', AGORA)).toBe(0)
    expect(diasVencida('2026-12-01', AGORA)).toBe(0)
    expect(diasVencida(undefined, AGORA)).toBe(0)
    expect(rotuloVencida('2026-10-21', AGORA)).toBeNull() // 14 dias: ainda não
    expect(rotuloVencida('2026-10-20', AGORA)).toBe('venceu há 15 dias — ainda vale?')
    expect(rotuloVencida('2026-10-04', AGORA)).toBe('venceu há 31 dias — ainda vale?')
    expect(rotuloVencida('2020-01-01', AGORA)).toMatch(/^venceu há \d+ dias — ainda vale\?$/)
    expect(rotuloVencida(undefined, AGORA)).toBeNull()
  })
})

describe('VencidaAcoes (07.3) — botões', () => {
  const vencida = (over: Partial<HubTask> = {}): HubTask => tk('demo-site', 'Garden Shop', 1, { title: 'Chave do Loja 2', due: '2026-10-01', ...over })

  /** fetch falso: registra as chamadas; /api/data devolve o estado do store. */
  function falso(responder?: (url: string) => Response | undefined) {
    const calls: { url: string; method: string; body: unknown }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined })
        return responder?.(url) ?? new Response(JSON.stringify(url === '/api/data' ? useHubStore.getState().data : { ok: true, mtime: 1 }), { status: 200 })
      }),
    )
    return calls
  }

  it('task aberta vencida há > 14 dias mostra rótulo e os 2 botões; task feita, recente ou sem due não mostram nada', () => {
    const { container, rerender } = render(<VencidaAcoes task={vencida()} />)
    expect(screen.getByTestId('vencida-rotulo').textContent).toBe('venceu há 34 dias — ainda vale?')
    expect(screen.getByRole('button', { name: 'feito' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'não precisa mais' })).toBeTruthy()
    rerender(<VencidaAcoes task={vencida({ status: 'done' })} />)
    expect(container.innerHTML).toBe('')
    rerender(<VencidaAcoes task={vencida({ due: '2026-10-25' })} />)
    expect(container.innerHTML).toBe('')
    rerender(<VencidaAcoes task={vencida({ due: undefined })} />)
    expect(container.innerHTML).toBe('')
  })

  it('servidor de escrita desligado: botões desativados com a dica e nenhuma chamada sai', () => {
    const calls = falso()
    useHubStore.setState({ apiAvailable: false })
    render(<VencidaAcoes task={vencida()} />)
    const feito = screen.getByRole('button', { name: 'feito' }) as HTMLButtonElement
    const nao = screen.getByRole('button', { name: 'não precisa mais' }) as HTMLButtonElement
    expect(feito.disabled).toBe(true)
    expect(nao.disabled).toBe(true)
    expect(feito.title).toContain('npm run server')
    expect(screen.getByText('somente leitura')).toBeTruthy()
    fireEvent.click(feito)
    fireEvent.click(nao)
    expect(calls).toHaveLength(0)
  })

  it('«feito» → PATCH /api/task {status: done} e a task vira feita no store', async () => {
    const calls = falso()
    useHubStore.setState({ apiAvailable: true })
    render(<VencidaAcoes task={vencida()} />)
    fireEvent.click(screen.getByRole('button', { name: 'feito' }))
    await waitFor(() => expect(calls.some((c) => c.url === '/api/data')).toBe(true))
    const patch = calls.find((c) => c.method === 'PATCH')!
    expect(patch.url).toBe('/api/task')
    expect(patch.body).toEqual({ projectId: 'demo-site', taskId: 'demo-site:task:1', status: 'done' })
    expect(calls.some((c) => c.url === '/api/task/remove')).toBe(false)
  })

  it('«não precisa mais» → POST /api/task/remove e depois recarrega os dados (ids mudam)', async () => {
    const calls = falso()
    useHubStore.setState({ apiAvailable: true })
    render(<VencidaAcoes task={vencida()} />)
    fireEvent.click(screen.getByRole('button', { name: 'não precisa mais' }))
    await waitFor(() => expect(calls.map((c) => c.url)).toEqual(['/api/task/remove', '/api/data']))
    expect(calls[0].method).toBe('POST')
    expect(calls[0].body).toEqual({ projectId: 'demo-site', taskId: 'demo-site:task:1' })
  })

  it('erro do servidor (409) aparece e a task NÃO fica marcada como feita', async () => {
    falso((url) => (url === '/api/task' ? new Response('arquivo modificado externamente', { status: 409 }) : undefined))
    useHubStore.setState({ apiAvailable: true })
    render(<VencidaAcoes task={vencida()} />)
    fireEvent.click(screen.getByRole('button', { name: 'feito' }))
    const alerta = await screen.findByRole('alert')
    expect(alerta.textContent).toContain('409')
    const t = useHubStore.getState().data.projects.find((p) => p.id === 'demo-site')!.tasks.find((x) => x.id === 'demo-site:task:1')!
    expect(t.status).toBe('todo')
  })

  it('aparece na lista de tarefas do projeto (TaskList) só para a vencida > 14 dias', () => {
    const tasks = [vencida(), tk('demo-site', 'Garden Shop', 0, { title: 'Religar o agendador', due: '2026-11-01' })]
    render(
      <MemoryRouter>
        <TaskList tasks={tasks} />
      </MemoryRouter>,
    )
    expect(screen.getAllByTestId('vencida-rotulo')).toHaveLength(1)
    expect(screen.getByTestId('vencida-demo-site:task:1')).toBeTruthy()
  })

  it('aparece no card do board', () => {
    const d = useHubStore.getState().data
    useHubStore.setState({
      data: { ...d, projects: d.projects.map((p) => (p.id === 'demo-site' ? { ...p, tasks: p.tasks.map((t) => (t.id === 'demo-site:task:1' ? { ...t, due: '2026-10-01' } : t)) } : p)) },
    })
    board()
    expect(within(screen.getByTestId('card-task-demo-site:task:1')).getByTestId('vencida-rotulo').textContent).toContain('venceu há 34 dias')
    expect(within(screen.getByTestId('card-task-demo-site:task:0')).queryByTestId('vencida-rotulo')).toBeNull()
  })
})
