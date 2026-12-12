import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { selectAllTags, selectAllTasks, selectByStatus, selectOverallProgress, useHubStore } from '../store/useHubStore.ts'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { useLocalStore } from '../store/useLocalStore.ts'
import { CommandPalette } from '../components/CommandPalette.tsx'
import { StatusBadge } from '../components/StatusBadge.tsx'
import { HomeView } from './HomeView.tsx'
import ProjectDetail from './ProjectDetail.tsx'
import BoardView from './BoardView.tsx'
import LinksView from './LinksView.tsx'
import SearchView from './SearchView.tsx'
import { fixture } from '../test/hubFixtures.ts'

/** EPIC 07 · 07.1 (projetos agrupados) e 07.2 (pausado sai de tudo). Hora congelada: due 2020 é sempre vencido. */

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-04T12:00:00'))
  useHubStore.setState({ data: fixture() })
  useAutopilotStore.setState({ online: null, inbox: null, estado: null, pendencias: null })
  useLocalStore.setState({ density: 'comfortable' })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const home = (url = '/') =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <HomeView />
    </MemoryRouter>,
  )

describe('Início — grade agrupada (07.1)', () => {
  it('só projetos raiz: subprojeto não vira card na grade', () => {
    home()
    expect(screen.getByTestId('card-garden')).toBeTruthy()
    expect(screen.queryByTestId('card-demo-site')).toBeNull()
    expect(screen.queryByTestId('card-garden-dashboard')).toBeNull()
  })

  it('card do pai mostra «N subprojetos» e soma as tarefas abertas dos filhos', () => {
    home()
    const card = screen.getByTestId('card-garden')
    expect(within(card).getByTestId('filhos-garden').textContent).toContain('2 subprojetos')
    // 2 próprias abertas + 2 do Loja + 1 do Dashboard
    expect(card.textContent).toContain('5 abertas')
    // atrasada do Loja aparece no card do pai
    expect(card.textContent).toContain('1 atrasada')
  })

  it('faixas: «1 negócio + Oficina», softwares, Máquina; oficina diz «usada por» e o negócio «usa»', () => {
    home()
    expect(within(screen.getByTestId('faixa-negocios')).getAllByRole('heading')[0].textContent).toBe('1 negócio + Oficina')
    expect(within(screen.getByTestId('faixa-negocios')).getByTestId('card-narracao')).toBeTruthy()
    expect(within(screen.getByTestId('faixa-softwares')).getByTestId('card-demo-fin')).toBeTruthy()
    expect(within(screen.getByTestId('faixa-maquina')).getByTestId('card-quick-launchers')).toBeTruthy()
    expect(screen.getByTestId('usa-garden').textContent).toBe('usa: Narração')
    expect(screen.getByTestId('usada-por-narracao').textContent).toBe('usada por: Garden')
    expect(screen.queryByTestId('faixa-sem-tipo')).toBeNull()
  })

  it('contagem «Projetos» = raízes vivas (sem filhos, sem pausado)', () => {
    home()
    // garden, narracao, demo-fin, quick-launchers
    const w = screen.getByText('Projetos', { selector: 'div' }).previousElementSibling
    expect(w?.textContent).toBe('4')
  })
})

describe('Início — pausado sai de tudo (07.2)', () => {
  it('prateleira «Pausados (1)» recolhida; o card pausado só existe dentro dela', () => {
    home()
    const prat = screen.getByTestId('prateleira-pausados') as HTMLDetailsElement
    expect(prat.open).toBe(false)
    expect(within(prat).getByText(/Pausados \(1\)/)).toBeTruthy()
    expect(within(prat).getByTestId('card-proj-kappa')).toBeTruthy()
    expect(within(prat).getByTestId('pausado-proj-kappa').textContent).toContain('desde 2026-10-11')
    expect(within(screen.getByTestId('faixa-negocios')).queryByTestId('card-proj-kappa')).toBeNull()
  })

  it('«Tasks atrasadas» e «Próximas ações» não contam o pausado', () => {
    home()
    // vencidas vivas: só «Chave do Loja 2» (a do CANAL-KAPPA pausado fica de fora)
    const w = screen.getByText('Tasks atrasadas').previousElementSibling
    expect(w?.textContent).toBe('1')
    expect(screen.getByText('Chave do Loja 2')).toBeTruthy()
    expect(screen.queryByText('pendência parada A')).toBeNull()
  })

  it('filtro /?status=paused lista o pausado; sem ele o filtro de tag não traz pausado', () => {
    home('/?status=paused')
    expect(screen.getByTestId('card-proj-kappa')).toBeTruthy()
    expect(screen.queryByTestId('card-garden')).toBeNull()
    cleanup()
    home('/?tag=crm') // a tag é do FILHO: acha o pai
    expect(screen.getByTestId('card-garden')).toBeTruthy()
    expect(screen.queryByTestId('card-proj-kappa')).toBeNull()
  })

  it('badge cinza «Pausado»', () => {
    render(<StatusBadge status="paused" />)
    const b = screen.getByText('Pausado')
    expect(b.getAttribute('style')).toContain('--color-st-paused')
  })

  it('seletores: tarefas, status, tags e progresso sem pausado', () => {
    const d = useHubStore.getState().data
    expect(selectAllTasks(d).some((t) => t.projectId === 'proj-kappa')).toBe(false)
    expect(selectByStatus(d).paused.map((p) => p.id)).toEqual(['proj-kappa'])
    expect(selectByStatus(d).active.map((p) => p.id)).toEqual(['garden', 'narracao', 'demo-fin', 'quick-launchers'])
    expect(selectAllTags(d).map((t) => t.tag).sort()).toEqual(['crm', 'garden'])
    // garden: 1 de 6 (17); os outros raiz com tasks: narracao 0, finance 0, launchers 0 -> (17+0+0+0)/4
    expect(selectOverallProgress(d)).toBe(4)
  })
})

describe('ProjectDetail — subprojetos (07.1)', () => {
  const detalhe = (id: string) =>
    render(
      <MemoryRouter initialEntries={[`/p/${id}`]}>
        <Routes>
          <Route path="/p/:id" element={<ProjectDetail />} />
          <Route path="/" element={<div>grade</div>} />
        </Routes>
      </MemoryRouter>,
    )

  it('pai: seção «Subprojetos» com card clicável por filho e tasks agrupadas', () => {
    detalhe('garden')
    const sec = screen.getByTestId('subprojetos')
    expect(within(sec).getByRole('heading').textContent).toContain('Subprojetos')
    const crm = within(sec).getByTestId('filho-demo-site')
    expect(crm.getAttribute('href')).toBe('/p/demo-site')
    expect(crm.textContent).toContain('Loja')
    expect(crm.textContent).toContain('2 abertas')
    expect(within(sec).getByTestId('filho-garden-dashboard').textContent).toContain('Dashboard')
    // grupos: Próprias · Instagram · Workshop 2 · Loja · Dashboard
    expect(screen.getByTestId('grupo-garden:own').textContent).toContain('Mapear o funil')
    expect(screen.getByTestId('grupo-garden:sub:Instagram').textContent).toContain('Cartazes 01-07')
    expect(screen.getByTestId('grupo-garden:sub:Workshop 2').textContent).toContain('Workshop 2: deploy do dash')
    expect(screen.getByTestId('grupo-demo-site').textContent).toContain('Religar o agendador')
    expect(screen.getByTestId('grupo-garden-dashboard').textContent).toContain('Deploy v1.10')
    // soma do cabeçalho: 5 abertas
    expect(screen.getByRole('heading', { name: /Tasks/ }).textContent).toContain('5 abertas')
    expect(screen.getByTestId('oficina-relacao').textContent).toContain('usa: Narração')
  })

  it('filho: voltar leva ao pai e a página não tem «Subprojetos»', () => {
    detalhe('demo-site')
    const voltar = screen.getByRole('link', { name: '← Garden' })
    expect(voltar.getAttribute('href')).toBe('/p/garden')
    expect(screen.queryByTestId('subprojetos')).toBeNull()
  })

  it('oficina mostra «usada por» com link para o negócio', () => {
    detalhe('narracao')
    const rel = screen.getByTestId('oficina-relacao')
    expect(rel.textContent).toBe('usada por: Garden')
    expect(within(rel).getByRole('link', { name: 'Garden' }).getAttribute('href')).toBe('/p/garden')
  })

  it('pausado: faixa com desde + doc de retomada', () => {
    detalhe('proj-kappa')
    const f = screen.getByTestId('faixa-pausado')
    expect(f.textContent).toContain('desde 2026-10-11')
    expect(f.textContent).toContain('CANAL-KAPPA/RETOMADA.md')
  })
})

describe('Board — sem pausado (07.2) e filtro por pai (07.1)', () => {
  const board = (url = '/board') =>
    render(
      <MemoryRouter initialEntries={[url]}>
        <BoardView />
      </MemoryRouter>,
    )

  it('tasks do projeto pausado não aparecem no board nem na lista de projetos', () => {
    board()
    expect(screen.queryByText('pendência parada B')).toBeNull()
    expect(screen.getByText('Religar o agendador')).toBeTruthy()
    const opts = screen.getAllByRole('option').map((o) => o.textContent)
    expect(opts).not.toContain('CANAL-KAPPA')
    expect(opts).toContain('↳ Loja')
  })

  it('filtrar por um pai traz também as tasks dos subprojetos', () => {
    board('/board?project=garden')
    expect(screen.getByText('Religar o agendador')).toBeTruthy()
    expect(screen.getByText('Deploy v1.10')).toBeTruthy()
    expect(screen.queryByText('tarefa narracao 0')).toBeNull()
  })
})

describe('Cmd-K, Busca e Links — subprojeto pelo nome dele e pelo do pai (07.1)', () => {
  it('Cmd-K: «Loja» acha o subprojeto; «Garden» acha o filho pelo nome do pai', () => {
    render(
      <MemoryRouter>
        <CommandPalette open onClose={() => undefined} />
      </MemoryRouter>,
    )
    const input = screen.getByLabelText('Busca global')
    fireEvent.change(input, { target: { value: 'Dashboard' } })
    const itens = screen.getAllByRole('button').map((b) => b.textContent ?? '')
    expect(itens.some((t) => t.includes('Dashboard') && t.includes('em Garden'))).toBe(true)
    fireEvent.change(input, { target: { value: 'em Garden' } })
    const pelaMae = screen.getAllByRole('button').map((b) => b.textContent ?? '')
    expect(pelaMae.some((t) => t.includes('Loja') && t.includes('em Garden'))).toBe(true)
    expect(pelaMae.some((t) => t.includes('Dashboard') && t.includes('em Garden'))).toBe(true)
  })

  it('Cmd-K sem busca lista só a grade (raiz, sem pausado)', () => {
    render(
      <MemoryRouter>
        <CommandPalette open onClose={() => undefined} />
      </MemoryRouter>,
    )
    const t = screen.getAllByRole('button').map((b) => b.textContent ?? '').join('|')
    expect(t).toContain('Garden')
    expect(t).not.toContain('CANAL-KAPPA')
    expect(t).not.toContain('Dashboard')
  })

  it('Busca: o nome do pai acha o filho (card «↳ em Garden»)', () => {
    render(
      <MemoryRouter initialEntries={['/search?q=Dashboard']}>
        <SearchView />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('pai-garden-dashboard').textContent).toContain('em Garden')
  })

  it('Links: o filtro acha o link do subprojeto pelo nome do pai e agrupa «Garden › Garden Shop»', () => {
    render(
      <MemoryRouter>
        <LinksView />
      </MemoryRouter>,
    )
    expect(screen.getByText('Garden › Garden Shop')).toBeTruthy()
    fireEvent.change(screen.getByPlaceholderText('Filtrar links…'), { target: { value: 'garden' } })
    expect(screen.getByText('Loja no ar')).toBeTruthy()
    fireEvent.change(screen.getByPlaceholderText('Filtrar links…'), { target: { value: 'zzz' } })
    expect(screen.queryByText('Loja no ar')).toBeNull()
  })
})
