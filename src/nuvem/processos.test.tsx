import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// Esta suíte roda o app COMO SE o build fosse `VITE_MODO=nuvem`.
vi.mock('../lib/modo.ts', () => ({ MODO_NUVEM: true }))

import type { ApInbox } from '../lib/autopilot.ts'
import { Leitor } from '../lib/nuvem/leitor.ts'
import { definirCliente } from '../lib/nuvem/sessao.ts'
import { useVisaoStore } from '../lib/nuvem/visaoStore.ts'
import { useProcessosNuvem } from '../lib/nuvem/processosDados.ts'
import { ErroNuvem } from '../lib/nuvem/tipos.ts'
import { criarClienteFalso, type ClienteFalso } from '../dev/clienteFalso.ts'
import { PESSOA_B, PESSOA_A, dadosExemplo } from '../dev/dadosExemplo.ts'
import { InboxBlock } from '../components/autopilot/Inbox.tsx'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { useNuvemStore } from '../store/useNuvemStore.ts'
import type { LinhaFeito, LinhaProcesso } from '../lib/processos.ts'
import { ligarGanchos } from './ligarGanchos.ts'

ligarGanchos()

/**
 * Story 09.5 — os processos da empresa, ONLINE: lidos e gravados direto nas tabelas `processos` e `processo_feitos` (nada passa
 * pelo PC). O relógio é de Brasília: quarta-feira, 02/12/2026, 14:05 (semana 2026-W49).
 */
const AGORA = Date.parse('2026-12-02T14:05:00-03:00')
const INBOX = dadosExemplo(AGORA)['/autopilot/inbox'] as ApInbox
let c: ClienteFalso
let seq = 0

function p(over: Partial<LinhaProcesso> = {}): LinhaProcesso {
  seq += 1
  return {
    id: `00000000-0000-4000-9000-${String(seq).padStart(12, '0')}`,
    area: 'Financeiro',
    nome: `Processo ${seq}`,
    instrucao: '',
    link: null,
    dono: 'person_a',
    quem: null,
    responsavel: 'person_a',
    cadencia: 'diaria',
    dia: null,
    prazo: null,
    ativo: true,
    parou_em: null,
    atualizado_por: PESSOA_A.id,
    atualizado_em: '2026-11-20T10:00:00Z',
    ...over,
  }
}

function preparar(como: typeof PESSOA_B, processos: LinhaProcesso[], feitos: LinhaFeito[] = [], opcoes: { pcLigado?: boolean } = {}) {
  c = criarClienteFalso({ pessoas: [PESSOA_B, PESSOA_A], sessao: { userId: como.id, email: 'x@exemplo.com' }, processos, feitos })
  for (const [k, v] of Object.entries(dadosExemplo(AGORA))) c.subir(k, v, new Date(AGORA).toISOString())
  c.baterCoracao(new Date(opcoes.pcLigado === false ? AGORA - 25 * 60_000 : AGORA).toISOString())
  definirCliente(c, new Leitor(c))
  useNuvemStore.setState({ status: 'ok', pessoa: como, pessoas: [PESSOA_B, PESSOA_A], aviso: null, conexao: true })
}

const tela = () =>
  render(
    <MemoryRouter>
      <InboxBlock />
    </MemoryRouter>,
  )
const titulo = () => screen.getByRole('heading', { level: 2 }).textContent
const numeroDoTitulo = () => Number(titulo()!.match(/Esperando (?:você|Alex|Sam|na empresa) (\d+)/)![1])

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(AGORA)
  seq = 0
  useVisaoStore.getState().reiniciar()
  useProcessosNuvem.getState().limpar()
  useAutopilotStore.setState({ online: true, inbox: INBOX, estado: null, erro: null, ligarSSE: () => () => undefined })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  useProcessosNuvem.getState().limpar()
  definirCliente(null, null)
})

describe('o «Esperando você» ganha os processos de quem é o dono', () => {
  it('a lista do Alex soma produção + processos, com o prazo escrito e o vencido primeiro', async () => {
    const hoje = p({ nome: 'Backup do Drive', cadencia: 'diaria' })
    const venceu = p({ nome: 'Virada mensal', cadencia: 'mensal', dia: 1, instrucao: 'Digitar o total do mês.' })
    const dela = p({ nome: 'Da Sam', dono: 'person_b', responsavel: 'person_b' })
    preparar(PESSOA_A, [hoje, venceu, dela])
    tela()
    await screen.findByTestId('processos-pendentes')
    expect(titulo()).toBe('Esperando você 6· 4 com outra pessoa') // 4 da produção + 2 processos
    const lista = within(screen.getByTestId('processos-pendentes'))
    const linhas = lista.getAllByRole('listitem')
    expect(linhas).toHaveLength(2)
    expect(linhas[0]).toHaveTextContent('Virada mensal')
    expect(linhas[0]).toHaveTextContent('atrasado: era para 01/12')
    expect(linhas[0]).toHaveAttribute('data-atrasado')
    expect(linhas[0]).toHaveTextContent('Digitar o total do mês.')
    expect(linhas[1]).toHaveTextContent('Backup do Drive')
    expect(linhas[1]).toHaveTextContent('vence hoje')
    expect(screen.queryByText('Da Sam')).toBeNull() // é da Sam: não entra na lista do Alex
  })

  it('marcar «feito» grava quem e o período (o banco carimba), tira da lista e o número cai; «desfazer» devolve', async () => {
    const venceu = p({ nome: 'Virada mensal', cadencia: 'mensal', dia: 1 })
    preparar(PESSOA_A, [venceu])
    tela()
    await screen.findByTestId('processos-pendentes')
    expect(numeroDoTitulo()).toBe(5)
    fireEvent.click(screen.getByTestId(`processo-feito-${venceu.id}`))
    await waitFor(() => expect(c.banco.feitos).toHaveLength(1))
    expect(c.banco.feitos[0]).toMatchObject({ processo_id: venceu.id, periodo: '2026-12', feito_por: PESSOA_A.id, nota: null })
    await waitFor(() => expect(screen.queryByTestId(`pendencia-processo-${venceu.id}`)).toBeNull())
    expect(numeroDoTitulo()).toBe(4)
    // sai da lista, mas fica o «desfazer» logo ali
    fireEvent.click(await screen.findByTestId(`processo-desfazer-${venceu.id}`))
    await waitFor(() => expect(c.banco.feitos).toHaveLength(0))
    await screen.findByTestId(`pendencia-processo-${venceu.id}`)
    expect(numeroDoTitulo()).toBe(5)
  })

  it('«com nota» grava a nota (aparada); nota vazia vira nula', async () => {
    const a = p({ nome: 'A' })
    const b = p({ nome: 'B' })
    preparar(PESSOA_A, [a, b])
    tela()
    await screen.findByTestId('processos-pendentes')
    fireEvent.click(screen.getByTestId(`processo-com-nota-${a.id}`))
    fireEvent.change(screen.getByTestId(`processo-nota-${a.id}`), { target: { value: '  guia paga, protocolo 123  ' } })
    fireEvent.click(screen.getByTestId(`processo-nota-ok-${a.id}`))
    await waitFor(() => expect(c.banco.feitos).toHaveLength(1))
    expect(c.banco.feitos[0]).toMatchObject({ processo_id: a.id, periodo: '2026-12-02', nota: 'guia paga, protocolo 123' })
    fireEvent.click(screen.getByTestId(`processo-com-nota-${b.id}`))
    fireEvent.click(screen.getByTestId(`processo-nota-ok-${b.id}`))
    await waitFor(() => expect(c.banco.feitos).toHaveLength(2))
    expect(c.banco.feitos.find((f) => f.processo_id === b.id)?.nota).toBeNull()
  })

  it('se a gravação falha, a linha CONTINUA na lista e a frase diz o motivo (nada de «feito» fingido)', async () => {
    const a = p({ nome: 'A' })
    preparar(PESSOA_A, [a])
    tela()
    await screen.findByTestId('processos-pendentes')
    c.falharProxima('marcarFeito', new ErroNuvem('rede', 'x', false))
    fireEvent.click(screen.getByTestId(`processo-feito-${a.id}`))
    expect((await screen.findByTestId(`processo-falha-${a.id}`)).textContent).toMatch(/Sem conexão com a internet/)
    expect(c.banco.feitos).toHaveLength(0)
    expect(screen.getByTestId(`pendencia-processo-${a.id}`)).toBeTruthy()
    expect(numeroDoTitulo()).toBe(5)
  })

  it('a Sam vê os dela; o terceiro vencido vira «Cobrar <quem>: …» na lista do responsável (e só nela)', async () => {
    const dela = p({ nome: 'Dela', dono: 'person_b', responsavel: 'person_b', cadencia: 'semanal', dia: 5 })
    const cobrar = p({ nome: 'Guia do imposto', dono: 'terceiro', quem: 'a contabilidade', responsavel: 'person_b', cadencia: 'mensal', dia: 1 })
    preparar(PESSOA_B, [dela, cobrar])
    tela()
    await screen.findByTestId('processos-pendentes')
    expect(titulo()).toBe('Esperando você 5· 5 com outra pessoa') // 3 + 2
    const linhas = within(screen.getByTestId('processos-pendentes')).getAllByRole('listitem')
    expect(linhas[0]).toHaveTextContent('Cobrar a contabilidade: Guia do imposto') // vencido primeiro
    expect(linhas[0]).toHaveAttribute('data-tipo', 'cobrar')
    expect(linhas[1]).toHaveTextContent('Dela')
    expect(linhas[1]).toHaveTextContent('vence 04/12')
    // o terceiro também aparece em «Com terceiros», vencido, dizendo de quem é a cobrança
    const com = screen.getByTestId('com-terceiros')
    expect(within(com).getByTestId(`com-terceiro-processo-${cobrar.id}-vencido`)).toHaveTextContent('«Cobrar a contabilidade: Guia do imposto» está na lista de Sam')
    // e na lista do Alex não há cobrança nenhuma
    fireEvent.click(screen.getByTestId('visao-person_a'))
    expect(screen.queryByTestId('processos-pendentes')).toBeNull()
    expect(titulo()).toBe('Esperando Alex 4· 4 com outra pessoa')
  })

  it('terceiro dentro do prazo: só em «Com terceiros», fora da conta dos dois', async () => {
    const t = p({ nome: 'Guia do imposto', dono: 'terceiro', quem: 'a contabilidade', responsavel: 'person_b', cadencia: 'mensal', dia: 10 })
    preparar(PESSOA_B, [t])
    tela()
    const linha = await screen.findByTestId(`com-terceiro-processo-${t.id}-linha`)
    expect(linha).toHaveTextContent('com a contabilidade · todo dia 10 · vence 10/12')
    expect(screen.queryByTestId('processos-pendentes')).toBeNull()
    expect(titulo()).toBe('Esperando você 3· 5 com outra pessoa') // nada mudou na conta dela
    expect(screen.queryByTestId(`com-terceiro-processo-${t.id}-vencido`)).toBeNull()
  })

  it('automático: nada na lista enquanto roda; «parou» vira pendência do responsável; «voltou a rodar» a tira', async () => {
    const a = p({ nome: 'Backup noturno', dono: 'auto', responsavel: 'person_a', cadencia: 'diaria' })
    preparar(PESSOA_A, [a])
    tela()
    await screen.findByTestId('seletor-visao')
    expect(screen.queryByTestId('processos-pendentes')).toBeNull()
    expect(numeroDoTitulo()).toBe(4)
    // alguém marca «parou» pela tela «Empresa»
    fireEvent.click(screen.getByTestId('visao-empresa'))
    fireEvent.click(await screen.findByTestId(`processo-parou-${a.id}`))
    await waitFor(() => expect(c.banco.processos[0].parou_em).not.toBeNull())
    const aviso = await screen.findByTestId(`person_a-pendencia-processo-${a.id}`)
    expect(aviso).toHaveAttribute('data-tipo', 'parou')
    expect(aviso).toHaveTextContent('Parou: Backup noturno')
    expect(aviso).toHaveTextContent('parou em 02/12')
    // «voltou a rodar» (na lista do Alex) limpa
    fireEvent.click(within(aviso).getByTestId(`person_a-processo-voltou-${a.id}`))
    await waitFor(() => expect(c.banco.processos[0].parou_em).toBeNull())
    await waitFor(() => expect(screen.queryByTestId(`person_a-pendencia-processo-${a.id}`)).toBeNull())
  })

  it('processo pausado não entra em lista nenhuma', async () => {
    preparar(PESSOA_A, [p({ nome: 'Pausado', ativo: false })])
    tela()
    await screen.findByTestId('seletor-visao')
    await waitFor(() => expect(useProcessosNuvem.getState().processos).not.toBeNull())
    expect(screen.queryByTestId('processos-pendentes')).toBeNull()
    expect(numeroDoTitulo()).toBe(4)
  })
})

describe('a tela «Empresa»: por área, com dono, cadência, próxima data e «feito»', () => {
  it('agrupa por área e escreve dono por extenso, cadência em palavras e a próxima data', async () => {
    const a = p({ area: 'Financeiro', nome: 'Virada mensal', cadencia: 'mensal', dia: 5, instrucao: 'Digitar custo.', link: 'https://exemplo.com/x' })
    const b = p({ area: 'Gestão', nome: 'Revisão de segunda', cadencia: 'semanal', dia: 1, dono: 'person_b', responsavel: 'person_b' })
    const cc = p({ area: 'Financeiro', nome: 'Contabilidade', dono: 'terceiro', quem: 'a contabilidade', responsavel: 'person_b', cadencia: 'avulsa', prazo: '2026-12-20' })
    const d = p({ area: 'Máquina', nome: 'Agendamentos', dono: 'auto', responsavel: 'person_a', cadencia: 'diaria' })
    preparar(PESSOA_B, [a, b, cc, d])
    tela()
    await screen.findByTestId('seletor-visao')
    fireEvent.click(screen.getByTestId('visao-empresa'))
    const areas = await screen.findAllByTestId(/^area-/)
    expect(areas.map((x) => x.getAttribute('data-testid'))).toEqual(['area-Financeiro', 'area-Gestão', 'area-Máquina'])
    expect(within(screen.getByTestId('area-Financeiro')).getAllByRole('listitem').map((x) => x.getAttribute('data-testid'))).toEqual([`processo-${cc.id}`, `processo-${a.id}`])
    expect(screen.getByTestId(`processo-dono-${a.id}`)).toHaveTextContent('Alex')
    expect(screen.getByTestId(`processo-dono-${cc.id}`)).toHaveTextContent('Terceirizado (a contabilidade)')
    expect(screen.getByTestId(`processo-dono-${d.id}`)).toHaveTextContent('Automático (roda sozinho)')
    expect(screen.getByTestId(`processo-cadencia-${a.id}`)).toHaveTextContent('todo dia 5')
    expect(screen.getByTestId(`processo-proxima-${a.id}`)).toHaveTextContent('próxima: 05/12 (vence 05/12)')
    expect(screen.getByTestId(`processo-cadencia-${b.id}`)).toHaveTextContent('toda segunda')
    expect(screen.getByTestId(`processo-cadencia-${cc.id}`)).toHaveTextContent('uma vez, até 20/12')
    expect(screen.getByTestId(`processo-estado-${d.id}`)).toHaveTextContent('roda sozinho')
    expect(screen.getByTestId('processos-total')).toHaveTextContent('4')
  })

  it('«feito» na tela: mostra quem e quando, a próxima data muda e o processo sai do «Esperando»; «desfazer» devolve', async () => {
    const a = p({ nome: 'Revisão', cadencia: 'semanal', dia: 5 })
    preparar(PESSOA_A, [a])
    tela()
    await screen.findByTestId('seletor-visao')
    fireEvent.click(screen.getByTestId('visao-empresa'))
    expect(await screen.findByTestId(`processo-estado-${a.id}`)).toHaveTextContent('a fazer')
    expect(screen.getByTestId(`processo-proxima-${a.id}`)).toHaveTextContent('próxima: 04/12')
    fireEvent.click(screen.getByTestId(`tela-processo-feito-${a.id}`))
    await waitFor(() => expect(c.banco.feitos).toHaveLength(1))
    expect(c.banco.feitos[0].periodo).toBe('2026-W49')
    await waitFor(() => expect(screen.getByTestId(`processo-estado-${a.id}`)).toHaveTextContent('feito'))
    expect(screen.getByTestId(`processo-feito-por-${a.id}`)).toHaveTextContent('feito por Alex em 02/12')
    expect(screen.getByTestId(`processo-proxima-${a.id}`)).toHaveTextContent('próxima: 11/12')
    expect(screen.getByTestId('empresa-contagem').textContent).toMatch(/Alex 4 \+ Sam 3/)
    fireEvent.click(screen.getByTestId(`tela-processo-desfazer-${a.id}`))
    await waitFor(() => expect(c.banco.feitos).toHaveLength(0))
    await waitFor(() => expect(screen.getByTestId(`processo-estado-${a.id}`)).toHaveTextContent('a fazer'))
    expect(screen.getByTestId('empresa-contagem').textContent).toMatch(/Alex 5 \+ Sam 3/)
  })

  it('a «Empresa» soma produção + processos por pessoa (Alex, Sam, terceiros) e o seletor mostra os mesmos números', async () => {
    preparar(PESSOA_A, [
      p({ nome: 'K1' }),
      p({ nome: 'K2', cadencia: 'mensal', dia: 1 }),
      p({ nome: 'J1', dono: 'person_b', responsavel: 'person_b' }),
      p({ nome: 'T1', dono: 'terceiro', quem: 'x', responsavel: 'person_a', cadencia: 'mensal', dia: 20 }),
      p({ nome: 'T2', dono: 'terceiro', quem: 'y', responsavel: 'person_b', cadencia: 'mensal', dia: 1 }),
    ])
    tela()
    await screen.findByTestId('seletor-visao')
    fireEvent.click(screen.getByTestId('visao-empresa'))
    await screen.findByTestId('processos-empresa')
    // 8 da produção (Alex 4 + Sam 3 + terceiros 1) + K1 e K2 (Alex), J1 e «Cobrar y» (Sam), T1 no prazo (terceiros)
    await waitFor(() => expect(screen.getByTestId('empresa-contagem').textContent).toMatch(/^13 itens esperam alguém: Alex 6 \+ Sam 5 \+ terceiros 2/))
    expect(titulo()).toBe('Esperando na empresa 13')
    expect(screen.getByTestId('visao-empresa').textContent).toBe('Empresa13')
    expect(screen.getByTestId('visao-person_a').textContent).toBe('Alex6')
    expect(screen.getByTestId('visao-person_b').textContent).toBe('Sam5')
    expect(within(screen.getByTestId('empresa-person_a')).getByRole('heading', { level: 3, name: /^Alex/ }).textContent).toBe('Alex 6')
    expect(within(screen.getByTestId('empresa-person_b')).getByRole('heading', { level: 3, name: /^Sam/ }).textContent).toBe('Sam 5')
    // «Com terceiros» da Empresa junta o do PC e os dois processos terceirizados
    expect(within(screen.getByTestId('com-terceiros')).getByRole('heading', { level: 3 }).textContent).toBe('Com terceiros 3')
  })

  it('criar pela tela: valida antes de gravar, grava SÓ as colunas do formulário e o processo já aparece na lista do dono', async () => {
    preparar(PESSOA_A, [])
    tela()
    await screen.findByTestId('seletor-visao')
    fireEvent.click(screen.getByTestId('visao-empresa'))
    expect(await screen.findByTestId('processos-vazio')).toBeTruthy()
    fireEvent.click(screen.getByTestId('processo-novo'))
    const form = await screen.findByTestId('form-processo')
    // vazio: a primeira frase do banco, em português; nada é gravado
    fireEvent.click(within(form).getByTestId('proc-salvar'))
    expect(within(form).getByTestId('proc-erro')).toHaveTextContent(/área/i)
    expect(c.banco.processos).toHaveLength(0)
    fireEvent.change(within(form).getByLabelText('Área'), { target: { value: 'Financeiro' } })
    fireEvent.change(within(form).getByLabelText('Nome do processo'), { target: { value: 'Conciliar o Cash App' } })
    fireEvent.change(within(form).getByLabelText('Link (opcional)'), { target: { value: 'exemplo.com' } })
    fireEvent.click(within(form).getByTestId('proc-salvar'))
    expect(within(form).getByTestId('proc-erro')).toHaveTextContent(/http/)
    fireEvent.change(within(form).getByLabelText('Link (opcional)'), { target: { value: 'https://exemplo.com/cash' } })
    fireEvent.change(within(form).getByLabelText('Cadência'), { target: { value: 'diaria' } })
    fireEvent.click(within(form).getByTestId('proc-salvar'))
    await waitFor(() => expect(c.banco.processos).toHaveLength(1))
    expect(c.banco.processos[0]).toMatchObject({
      area: 'Financeiro',
      nome: 'Conciliar o Cash App',
      link: 'https://exemplo.com/cash',
      dono: 'person_a', // o dono sugerido é quem está criando
      responsavel: 'person_a',
      cadencia: 'diaria',
      dia: null,
      prazo: null,
      ativo: true,
      atualizado_por: PESSOA_A.id,
    })
    await waitFor(() => expect(screen.queryByTestId('form-processo')).toBeNull())
    await screen.findByTestId(`area-Financeiro`)
    await waitFor(() => expect(screen.getByTestId('empresa-contagem').textContent).toMatch(/Alex 5/))
    // o mesmo nome na mesma área é recusado (e o banco também recusaria)
    fireEvent.click(screen.getByTestId('processo-novo'))
    const f2 = await screen.findByTestId('form-processo')
    fireEvent.change(within(f2).getByLabelText('Área'), { target: { value: 'Financeiro' } })
    fireEvent.change(within(f2).getByLabelText('Nome do processo'), { target: { value: 'Conciliar o Cash App' } })
    fireEvent.change(within(f2).getByLabelText('Cadência'), { target: { value: 'diaria' } })
    fireEvent.click(within(f2).getByTestId('proc-salvar'))
    expect(within(f2).getByTestId('proc-erro')).toHaveTextContent(/já existe/i)
    expect(c.banco.processos).toHaveLength(1)
  })

  it('terceirizado pede «com quem» e quem cobra; avulsa pede a data; cada cadência mostra só o seu campo', async () => {
    preparar(PESSOA_B, [])
    tela()
    await screen.findByTestId('seletor-visao')
    fireEvent.click(screen.getByTestId('visao-empresa'))
    fireEvent.click(await screen.findByTestId('processo-novo'))
    const form = await screen.findByTestId('form-processo')
    expect((within(form).getByLabelText('Dono') as HTMLSelectElement).value).toBe('person_b')
    fireEvent.change(within(form).getByLabelText('Dono'), { target: { value: 'terceiro' } })
    expect(within(form).getByLabelText('Com quem')).toBeTruthy()
    expect(within(form).getByLabelText('Quem cobra')).toBeTruthy()
    fireEvent.change(within(form).getByLabelText('Área'), { target: { value: 'Financeiro' } })
    fireEvent.change(within(form).getByLabelText('Nome do processo'), { target: { value: 'Guia' } })
    fireEvent.click(within(form).getByTestId('proc-salvar'))
    expect(within(form).getByTestId('proc-erro')).toHaveTextContent(/com quem/i)
    fireEvent.change(within(form).getByLabelText('Com quem'), { target: { value: '  a contabilidade ' } })
    expect(within(form).getByLabelText('Dia da semana')).toBeTruthy()
    fireEvent.change(within(form).getByLabelText('Cadência'), { target: { value: 'avulsa' } })
    expect(within(form).queryByLabelText('Dia da semana')).toBeNull()
    fireEvent.click(within(form).getByTestId('proc-salvar'))
    expect(within(form).getByTestId('proc-erro')).toHaveTextContent(/data limite/i)
    fireEvent.change(within(form).getByLabelText('Até quando'), { target: { value: '2026-12-20' } })
    fireEvent.click(within(form).getByTestId('proc-salvar'))
    await waitFor(() => expect(c.banco.processos).toHaveLength(1))
    expect(c.banco.processos[0]).toMatchObject({ dono: 'terceiro', quem: 'a contabilidade', responsavel: 'person_b', cadencia: 'avulsa', dia: null, prazo: '2026-12-20' })
  })

  it('editar muda o dono e a pendência vai junto; pausar tira dos «Esperando»; reativar devolve; apagar só sem histórico', async () => {
    const a = p({ nome: 'Revisão' })
    preparar(PESSOA_A, [a])
    tela()
    await screen.findByTestId('seletor-visao')
    fireEvent.click(screen.getByTestId('visao-empresa'))
    // editar: Alex → Sam
    fireEvent.click(await screen.findByTestId(`processo-editar-${a.id}`))
    const form = await screen.findByTestId('form-processo')
    expect(within(form).getByRole('heading', { name: 'Editar processo' })).toBeTruthy()
    fireEvent.change(within(form).getByLabelText('Dono'), { target: { value: 'person_b' } })
    fireEvent.click(within(form).getByTestId('proc-salvar'))
    await waitFor(() => expect(c.banco.processos[0].dono).toBe('person_b'))
    expect(c.banco.processos[0]).toMatchObject({ responsavel: 'person_b', id: a.id })
    await waitFor(() => expect(screen.getByTestId('empresa-contagem').textContent).toMatch(/Alex 4 \+ Sam 4/))
    // pausar
    fireEvent.click(screen.getByTestId(`processo-pausar-${a.id}`))
    await waitFor(() => expect(c.banco.processos[0].ativo).toBe(false))
    await waitFor(() => expect(screen.getByTestId(`processo-estado-${a.id}`)).toHaveTextContent('pausado'))
    expect(screen.getByTestId('empresa-contagem').textContent).toMatch(/Alex 4 \+ Sam 3/)
    expect(screen.getByTestId(`processo-pausar-${a.id}`)).toHaveTextContent('reativar')
    fireEvent.click(screen.getByTestId(`processo-pausar-${a.id}`))
    await waitFor(() => expect(c.banco.processos[0].ativo).toBe(true))
    // com «feito» no histórico não se apaga (pausa-se): o botão some
    fireEvent.click(await screen.findByTestId(`tela-processo-feito-${a.id}`))
    await waitFor(() => expect(c.banco.feitos).toHaveLength(1))
    await waitFor(() => expect(screen.queryByTestId(`processo-apagar-${a.id}`)).toBeNull())
    // outro processo, sem histórico: dois toques para apagar
    c.banco.processos.push(p({ nome: 'Sem histórico' }))
    await useProcessosNuvem.getState().carregar()
    const b = c.banco.processos[1]
    fireEvent.click(await screen.findByTestId(`processo-apagar-${b.id}`))
    expect(screen.getByTestId(`processo-apagar-${b.id}`)).toHaveTextContent('apagar mesmo?')
    expect(c.banco.processos).toHaveLength(2)
    fireEvent.click(screen.getByTestId(`processo-apagar-${b.id}`))
    await waitFor(() => expect(c.banco.processos).toHaveLength(1))
  })

  it('o banco recusa (permissão): a frase aparece na tela e a lista continua como estava', async () => {
    const a = p({ nome: 'Revisão' })
    preparar(PESSOA_A, [a])
    tela()
    await screen.findByTestId('seletor-visao')
    fireEvent.click(screen.getByTestId('visao-empresa'))
    c.falharProxima('mudarProcesso', new ErroNuvem('permissao', 'Esta conta não tem permissão para isso.'))
    fireEvent.click(await screen.findByTestId(`processo-pausar-${a.id}`))
    expect((await screen.findByTestId('processos-falha')).textContent).toBe('Esta conta não tem permissão para isso.')
    expect(c.banco.processos[0].ativo).toBe(true)
  })
})

describe('tudo com o PC desligado: nada passa pelo trabalhador', () => {
  it('com o PC fora há 25 min, criar, marcar «feito», pausar e «parou» funcionam e NENHUM pedido é criado na fila do PC', async () => {
    const a = p({ nome: 'Revisão' })
    const auto = p({ nome: 'Backup', dono: 'auto', responsavel: 'person_a' })
    preparar(PESSOA_A, [a, auto], [], { pcLigado: false })
    tela()
    await screen.findByTestId('processos-pendentes')
    fireEvent.click(screen.getByTestId(`processo-feito-${a.id}`))
    await waitFor(() => expect(c.banco.feitos).toHaveLength(1))
    fireEvent.click(screen.getByTestId('visao-empresa'))
    fireEvent.click(await screen.findByTestId(`processo-parou-${auto.id}`))
    await waitFor(() => expect(c.banco.processos.find((x) => x.id === auto.id)?.parou_em).not.toBeNull())
    fireEvent.click(screen.getByTestId(`processo-pausar-${a.id}`))
    await waitFor(() => expect(c.banco.processos.find((x) => x.id === a.id)?.ativo).toBe(false))
    expect(c.banco.comandos).toHaveLength(0)
    expect(c.chamadas.map((x) => x.metodo)).not.toContain('inserirComando')
    // a conta continua certa sem o PC: 4 da produção + o «Parou» do automático
    await waitFor(() => expect(screen.getByTestId('visao-person_a').textContent).toBe('Alex5'))
  })
})
