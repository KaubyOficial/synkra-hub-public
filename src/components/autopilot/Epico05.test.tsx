import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useAutopilotStore } from '../../store/useAutopilotStore.ts'
import { ContagensTabela, InboxBlock } from './Inbox.tsx'
import { ProjectCard } from '../ProjectCard.tsx'
import type { ApEstado, ApInbox, ApProjeto } from '../../lib/autopilot.ts'
import type { HubProject } from '../../lib/types.ts'
import { item } from '../../test/autopilotFixtures.ts'

/** Épico 05 · 05.5 e o "de quem é" da 05.1: o card pausado, o rodapé de pendências e o item de terceiro no inbox. */

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const zero = { total: 0, humano: 0, ia: 0, codigo: 0, terceiro: 0, parados: 0, fim: 0 }

function proj(over: Partial<ApProjeto>): ApProjeto {
  return {
    id: 'x',
    tipo: 'fila',
    slug: null,
    modo: 'observar',
    inativo: null,
    erro: null,
    avisos: [],
    contagens: zero,
    rodando: [],
    mais_antigo_dele: null,
    ...over,
  }
}

const ESTADO = {
  versao: 1,
  gerado_em: '2026-10-31T20:00:00-03:00',
  daemon: { vivo: true, ultimo_tick: null, pausado: true },
  projetos: [
    proj({ id: 'omega', tipo: 'omega', contagens: { ...zero, total: 9, humano: 7, terceiro: 2 } }),
    proj({
      id: 'kappa',
      tipo: 'pausado',
      modo: 'pausado',
      nota: 'Pausado desde 11/10/2026 ("pode esquecer eles").',
      doc_retomada: 'CANAL-KAPPA/RETOMADA.md',
    }),
  ],
} as unknown as ApEstado

describe('Início — projeto pausado vira card cinza (05.5)', () => {
  it('fora da tabela de contagens, com a nota e o doc de retomada', () => {
    useAutopilotStore.setState({ estado: ESTADO })
    render(
      <MemoryRouter>
        <ContagensTabela />
      </MemoryRouter>,
    )
    const tabela = screen.getByRole('table')
    expect(within(tabela).getByText('omega')).toBeTruthy()
    expect(within(tabela).queryByText('kappa')).toBeNull()
    const card = screen.getByTestId('pausado-kappa')
    expect(card.textContent).toContain('pode esquecer eles')
    expect(card.textContent).toContain('CANAL-KAPPA/RETOMADA.md')
    expect(card.textContent).toContain('⏸ pausado')
  })
})

describe('inbox — item esperando outra pessoa (05.1)', () => {
  const f214 = item({
    projeto: 'omega',
    item: 'O.001',
    etapa: 'gravacao_de',
    rotulo: 'Narração principal',
    ator: 'terceiro',
    dele: false,
    gate: null,
    de_terceiro: true,
    quem: 'o locutor (freelancer) e a sócia',
    espera: 'a sócia marcar a col E',
  })
  const INBOX: ApInbox = {
    total: 0,
    terceiros: 1,
    gerado_em: '2026-10-31T20:00:00-03:00',
    grupos: [
      {
        projeto: 'omega',
        tipo: 'omega',
        modo: 'observar',
        total: 0,
        terceiros: 1,
        etapas: [{ etapa: 'gravacao_de', rotulo: 'Narração principal', itens: [f214], terceiro: true, quem: f214.quem }],
      },
    ],
  }

  it('aparece mesmo sem nada seu, com "de quem é", e não conta em "esperando você"', () => {
    useAutopilotStore.setState({ online: true, inbox: INBOX, erro: null, botoes: {} })
    render(
      <MemoryRouter>
        <InboxBlock />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByTestId('ver-tudo'))   // 07.5: a lista só abre ao clicar
    expect(screen.queryByText(/Nada esperando você/)).toBeNull()
    // no título do bloco ("· 1 com outra pessoa") e no grupo do projeto ("+1 com outra pessoa")
    expect(screen.getAllByText(/1 com outra pessoa/).length).toBe(2)
    expect(screen.getByText(/Narração principal \(1\) — com o locutor/)).toBeTruthy()
    expect(screen.getByTestId('terceiro-O.001').textContent).toContain('a sócia marcar a col E')
  })
})

describe('card do grid — rodapé de pendências (05.5)', () => {
  const P = {
    id: 'demo-faturas',
    name: 'Fatura Hub',
    status: 'active',
    description: '',
    progress: 50,
    progressMode: 'auto',
    tasks: [],
    links: [],
    tags: [],
    lastTouched: Date.now(),
  } as unknown as HubProject

  it('mostra N pendências e a fonte', () => {
    render(
      <MemoryRouter>
        <ProjectCard project={P} pendencias={{ secoes: 1, itens: 3, fonte: 'docs/PENDENCIAS-DO-SITE.md' }} />
      </MemoryRouter>,
    )
    const r = screen.getByTestId('pendencias-demo-faturas')
    expect(r.textContent).toContain('3 pendências suas')
    expect(r.textContent).toContain('docs/PENDENCIAS-DO-SITE.md')
  })

  it('1 no singular; sem pendência, sem rodapé', () => {
    const { rerender } = render(
      <MemoryRouter>
        <ProjectCard project={P} pendencias={{ secoes: 1, itens: 1, fonte: null }} />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('pendencias-demo-faturas').textContent).toContain('1 pendência sua')
    rerender(
      <MemoryRouter>
        <ProjectCard project={P} pendencias={null} />
      </MemoryRouter>,
    )
    expect(screen.queryByTestId('pendencias-demo-faturas')).toBeNull()
  })
})
