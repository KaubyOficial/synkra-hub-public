import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// Esta suíte roda o app COMO SE o build fosse `VITE_MODO=nuvem`.
vi.mock('../lib/modo.ts', () => ({ MODO_NUVEM: true }))

import { ap, ApErro, FRASE_OK } from '../lib/autopilot.ts'
import { api } from '../lib/api.ts'
import { Leitor } from '../lib/nuvem/leitor.ts'
import { useComandosStore } from '../lib/nuvem/comandos.ts'
import { definirCliente, definirPessoa } from '../lib/nuvem/sessao.ts'
import { ErroNuvem } from '../lib/nuvem/tipos.ts'
import { criarClienteFalso, type ClienteFalso } from '../dev/clienteFalso.ts'
import { PESSOA_B, PESSOA_A, SENHA_EXEMPLO, dadosExemplo } from '../dev/dadosExemplo.ts'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { useHubStore } from '../store/useHubStore.ts'
import { useNuvemStore, pessoaAtual } from '../store/useNuvemStore.ts'
import { Botoes } from '../components/autopilot/Botoes.tsx'
import { AjustesAutopilot } from '../components/autopilot/AjustesAutopilot.tsx'
import { AbrirLink, enderecoSeguro } from '../components/nuvem/AbrirLink.tsx'
import { FilaDePedidos } from '../components/nuvem/FilaDePedidos.tsx'
import { LinkRow } from '../components/LinkRow.tsx'
import { linhasDaFaixa, FaixaNuvem } from '../components/nuvem/FaixaNuvem.tsx'
import { BOTOES, item } from '../test/autopilotFixtures.ts'
import { ConfiguracaoInvalidaView, EntrarView, NaoLiberadaView } from './EntrarView.tsx'
import { abrirClienteDoSite } from './Raiz.tsx'
import { ligarGanchos } from './ligarGanchos.ts'

ligarGanchos()

let c: ClienteFalso

function preparar(opts: { pessoa?: typeof PESSOA_B } = {}) {
  const eu = opts.pessoa ?? PESSOA_B
  c = criarClienteFalso({
    pessoas: [PESSOA_B, PESSOA_A],
    contas: [
      { email: 'person_b@exemplo.com', senha: SENHA_EXEMPLO, userId: PESSOA_B.id },
      { email: 'visitante@exemplo.com', senha: SENHA_EXEMPLO, userId: 'quem-e-esse' },
    ],
    sessao: { userId: eu.id, email: 'x@exemplo.com' },
  })
  for (const [k, v] of Object.entries(dadosExemplo())) c.subir(k, v)
  c.baterCoracao(new Date().toISOString())
  definirCliente(c, new Leitor(c))
  definirPessoa(eu)
  useNuvemStore.setState({ status: 'ok', pessoa: eu, pessoas: [PESSOA_B, PESSOA_A], aviso: null, conexao: true })
}

beforeEach(() => {
  useHubStore.getState().reiniciar()
  useComandosStore.getState().limpar()
  useNuvemStore.getState().zerarInicio()
  useAutopilotStore.setState({ ligarSSE: () => () => undefined })
  preparar()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  definirCliente(null, null)
  definirPessoa(null)
})

const itemViagem = () =>
  item({
    projeto: 'gamma',
    item: 'H.009',
    etapa: 'roteiro.otimizar',
    gate: { instrucao: 'Lapide', botoes: ['escrita_final_ok'], links: [] },
    links: [],
    // 08.3: a aprovação online leva a impressão do Doc que o PC publicou no item
    prova_escrita: { v: 1, etapa: 'roteiro.otimizar', doc: 'ab'.repeat(16) },
  })

function montarBotoes() {
  useAutopilotStore.setState({ online: true, botoes: BOTOES, estado: null, health: null })
  return render(
    <MemoryRouter>
      <Botoes item={itemViagem()} />
    </MemoryRouter>,
  )
}

describe('nenhum pedido sai para /api nem /autopilot', () => {
  it('as funções de ap e api leem do snapshot e escrevem na fila', async () => {
    const fetchEspiao = vi.fn(() => Promise.reject(new Error('fetch proibido no modo nuvem')))
    vi.stubGlobal('fetch', fetchEspiao)
    const estado = await ap.estado()
    expect(estado.projetos.map((p) => p.id)).toContain('beta')
    expect((await ap.inbox()).total).toBe(4)
    expect((await ap.botoes()).botoes.aprovar_outline).toBeTruthy()
    expect((await ap.item('beta', 'J.011')).item.item).toBe('J.011')
    expect(await ap.arquivo('/autopilot/itens/beta/J.011/arquivo/outline')).toContain('rios mais longos')
    expect((await api.getData()).projects.length).toBeGreaterThan(0)
    await api.addTask({ projectId: 'omega', title: 'Gravar o capítulo 5' })
    await ap.acao('escrita_final_ok', { projeto: 'gamma', item: 'H.009' })
    expect(fetchEspiao).not.toHaveBeenCalled()
  })

  it('chave que o PC não sobe vira ApErro(404) «detalhe só no PC»; log ao vivo também', async () => {
    await expect(ap.item('beta', 'J.999')).rejects.toMatchObject({ status: 404, message: 'detalhe só no PC' })
    await expect(ap.log('beta', 'J.011', 31)).rejects.toBeInstanceOf(ApErro)
    await expect(ap.loop('naoexiste')).rejects.toMatchObject({ status: 404 })
  })

  it('antes do primeiro envio do PC a frase é outra: «o PC ainda não enviou nada»', async () => {
    c.banco.snapshot.clear()
    c.banco.batimento = null
    await expect(ap.inbox()).rejects.toMatchObject({ status: 404, message: 'o PC ainda não enviou nada' })
  })

  it('health: o PC está vivo pelo batimento, não pelo corpo da resposta', async () => {
    expect((await ap.health()).daemon.vivo).toBe(true)
    c.baterCoracao(new Date(Date.now() - 10 * 60_000).toISOString())
    await (await import('../lib/nuvem/sessao.ts')).leitorAtual().atualizar()
    expect((await ap.health()).daemon.vivo).toBe(false)
  })

  it('tempo do ciclo só muda no PC; pausar vira pedido', async () => {
    await expect(ap.salvarConfig({ tick_segundos: 30 })).rejects.toMatchObject({ status: 400 })
    await ap.salvarConfig({ pausado: true, modos: { beta: 'observar' } })
    const linha = c.banco.comandos[0]
    expect(linha).toMatchObject({ tipo: 'hub', nome: 'config', projeto: null, item: null, args: { pausado: true, modos: { beta: 'observar' } } })
  })
})

describe('o contrato dos pedidos', () => {
  it('acao: nome do botão, projeto, item e só os campos preenchidos em args', async () => {
    await ap.acao('trocar_titulo', { projeto: 'beta', item: 'J.011', fala: 'ok', titulo: 'Novo título', url: '', n: 3, escopo: 'canal' })
    expect(c.banco.comandos[0]).toMatchObject({
      tipo: 'acao',
      nome: 'trocar_titulo',
      projeto: 'beta',
      item: 'J.011',
      args: { fala: 'ok', titulo: 'Novo título', n: 3, escopo: 'canal' },
    })
  })

  it('task_patch leva o título esperado; sem ele o pedido nem sai (as tarefas são por posição)', async () => {
    await expect(api.patchTask({ projectId: 'omega', taskId: 'omega:task:1', status: 'done' })).rejects.toThrow(/nome da tarefa/)
    expect(c.banco.comandos).toHaveLength(0)
    await api.patchTask({ projectId: 'omega', taskId: 'omega:task:1', tituloEsperado: 'Revisar a tradução em italiano', status: 'done' })
    expect(c.banco.comandos[0]).toMatchObject({
      tipo: 'hub',
      nome: 'task_patch',
      projeto: 'omega',
      args: { taskId: 'omega:task:1', titulo_esperado: 'Revisar a tradução em italiano', status: 'done' },
    })
    await api.removeTask({ projectId: 'omega', taskId: 'omega:task:0', tituloEsperado: 'Gravar a narração do capítulo 4' })
    await api.addLink({ projectId: 'omega', label: 'Roteiro', url: 'https://exemplo.com/a' })
    await api.setProgress('omega', 'auto')
    expect(c.banco.comandos.map((x) => x.nome)).toEqual(['task_patch', 'task_remove', 'link_add', 'progress_set'])
    expect(c.banco.comandos[3].args).toEqual({ progress: 'auto' })
  })
})

describe('Botões: «na fila» → «feito» ou o erro', () => {
  it('clicar mostra «na fila» e desabilita; a frase de sucesso só vem depois de «feito»', async () => {
    montarBotoes()
    const botao = screen.getByRole('button', { name: /Escrita final OK/ })
    fireEvent.click(botao)
    // 08.3: a escrita final é uma das aprovações guardadas — o texto é o de «esperando o PC», nunca «feito» antes de o PC confirmar
    await waitFor(() => expect(screen.getByRole('button', { name: /Escrita final OK · Aprovado, esperando o PC/ })).toBeDisabled())
    expect(screen.getByTestId('pedidos-H.009')).toHaveTextContent('Aprovado, esperando o PC')
    expect(screen.queryByText(/Pronto: escrita final marcada/)).toBeNull()
    expect(c.banco.comandos).toHaveLength(1)

    const id = c.banco.comandos[0].id
    c.andar(id, 'executando')
    await act(() => useComandosStore.getState().atualizar())
    expect(await screen.findByRole('button', { name: /· executando/ })).toBeDisabled()

    c.andar(id, 'feito')
    await act(() => useComandosStore.getState().atualizar())
    await waitFor(() => expect(screen.getByTestId('pedidos-H.009')).toHaveTextContent('feito'))
    expect(screen.getByTestId('pedidos-H.009')).toHaveTextContent(FRASE_OK.escrita_final_ok)
    expect(screen.getByRole('button', { name: 'Escrita final OK' })).toBeEnabled()
  })

  it('duplo clique = um pedido só', async () => {
    montarBotoes()
    const botao = screen.getByRole('button', { name: /Escrita final OK/ })
    fireEvent.click(botao)
    fireEvent.click(botao)
    await waitFor(() => expect(c.banco.comandos).toHaveLength(1))
    await new Promise((r) => setTimeout(r, 30))
    expect(c.banco.comandos).toHaveLength(1)
  })

  it('o pedido que o PC recusou mostra a frase do erro e libera o botão', async () => {
    montarBotoes()
    fireEvent.click(screen.getByRole('button', { name: /Escrita final OK/ }))
    await waitFor(() => expect(c.banco.comandos).toHaveLength(1))
    c.andar(c.banco.comandos[0].id, 'erro', 'o item já mudou de etapa')
    await act(() => useComandosStore.getState().atualizar())
    await waitFor(() => expect(screen.getByTestId('pedidos-H.009')).toHaveTextContent('deu erro: o item já mudou de etapa'))
    expect(screen.getByRole('button', { name: 'Escrita final OK' })).toBeEnabled()
  })

  it('sem internet no clique: mostra o erro e deixa o botão livre', async () => {
    montarBotoes()
    c.falharProxima('inserirComando', new ErroNuvem('permissao', 'Esta conta não tem permissão para isso.'))
    fireEvent.click(screen.getByRole('button', { name: /Escrita final OK/ }))
    expect(await screen.findByText('Esta conta não tem permissão para isso.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Escrita final OK' })).toBeEnabled()
    expect(c.banco.comandos).toHaveLength(0)
  })

  it('depois de recarregar a página o botão continua «Aprovado, esperando o PC» (vem do banco), também o da outra pessoa', async () => {
    c.banco.comandos.push({
      id: 7,
      criado_por: PESSOA_A.id,
      criado_em: new Date().toISOString(),
      tipo: 'acao',
      nome: 'escrita_final_ok',
      projeto: 'gamma',
      item: 'H.009',
      args: {},
      status: 'pendente',
      mensagem: null,
      executado_em: null,
    })
    montarBotoes()
    await act(() => useComandosStore.getState().atualizar())
    expect(await screen.findByRole('button', { name: /Escrita final OK · Aprovado, esperando o PC/ })).toBeDisabled()
    expect(screen.getByTestId('pedidos-H.009')).toHaveTextContent('pedido de Alex')
  })
})

describe('Links: nenhuma URL sobe; «abrir» vira pedido', () => {
  it('link com url vazia mostra «link indisponível online», sem href e sem «copiar»', () => {
    render(
      <LinkRow
        link={{ id: 'a:link:0', label: 'Planilha de roteiros', url: '', type: 'sheet', projectId: 'a', projectName: 'Projeto Beta' }}
      />,
    )
    expect(screen.getByTestId('link-indisponivel')).toHaveTextContent('link indisponível online')
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByText('copiar')).toBeNull()
  })

  it('clicar pede o endereço ao PC e, quando chega (https), aparece «abrir agora» seguro', async () => {
    render(<AbrirLink projeto="beta" item="J.011" nome="planilha" rotulo="Planilha" />)
    fireEvent.click(await screen.findByRole('button', { name: /Planilha/ })) // (sem linha na tabela: cai no pedido ao PC)
    await waitFor(() => expect(c.banco.comandos).toHaveLength(1))
    expect(c.banco.comandos[0]).toMatchObject({ tipo: 'abrir_link', nome: 'planilha', projeto: 'beta', item: 'J.011', args: {} })
    expect(await screen.findByText(/na fila/)).toBeInTheDocument()
    c.andar(c.banco.comandos[0].id, 'feito', 'https://docs.google.com/spreadsheets/d/exemplo/edit')
    await act(() => useComandosStore.getState().atualizar())
    const a = await screen.findByRole('link', { name: /abrir agora/ })
    expect(a).toHaveAttribute('href', 'https://docs.google.com/spreadsheets/d/exemplo/edit')
    expect(a).toHaveAttribute('rel', 'noopener noreferrer')
    expect(a).toHaveAttribute('target', '_blank')
  })

  it('mensagem que não é https (ou «link expirado») nunca vira link', async () => {
    expect(enderecoSeguro('javascript:alert(1)')).toBeNull()
    expect(enderecoSeguro('http://x.com')).toBeNull()
    expect(enderecoSeguro('link expirado')).toBeNull()
    expect(enderecoSeguro('https://docs.google.com/a')).toBe('https://docs.google.com/a')
    c.banco.comandos.push({
      id: 3, criado_por: PESSOA_B.id, criado_em: new Date().toISOString(), tipo: 'abrir_link', nome: 'planilha',
      projeto: 'beta', item: 'J.011', args: {}, status: 'feito', mensagem: 'link expirado', executado_em: new Date().toISOString(),
    })
    render(<AbrirLink projeto="beta" item="J.011" nome="planilha" rotulo="Planilha" />)
    await act(() => useComandosStore.getState().atualizar())
    expect(await screen.findByText(/link expirado/)).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getByRole('button', { name: 'pedir de novo' })).toBeInTheDocument()
  })
})

describe('Edições do hub: sem piscar e voltando ao valor do servidor se der erro', () => {
  const projeto = () => useHubStore.getState().data.projects.find((p) => p.id === 'omega')!
  const tarefa = () => projeto().tasks.find((t) => t.id === 'omega:task:0')!

  async function carregar() {
    await useHubStore.getState().load()
    expect(tarefa().status).toBe('todo')
  }

  it('o clique aparece na hora e SEGUE aparecendo depois de nova leitura enquanto o pedido está na fila', async () => {
    await carregar()
    useHubStore.getState().setTaskStatusLocal('omega', 'omega:task:0', 'done')
    await api.patchTask({ projectId: 'omega', taskId: 'omega:task:0', tituloEsperado: tarefa().title, status: 'done' })
    expect(tarefa().status).toBe('done')
    await useHubStore.getState().refresh() // a leitura nova ainda traz o valor velho
    expect(tarefa().status).toBe('done')
    await act(() => useComandosStore.getState().atualizar())
    expect(tarefa().status).toBe('done')
  })

  it('pedido com erro: volta ao valor do servidor e a frase do erro aparece', async () => {
    await carregar()
    render(<FilaDePedidos />)
    useHubStore.getState().setTaskStatusLocal('omega', 'omega:task:0', 'done')
    await api.patchTask({ projectId: 'omega', taskId: 'omega:task:0', tituloEsperado: tarefa().title, status: 'done' })
    expect(tarefa().status).toBe('done')
    c.andar(c.banco.comandos[0].id, 'erro', 'a tarefa dessa posição já mudou')
    await act(() => useComandosStore.getState().atualizar())
    await waitFor(() => expect(tarefa().status).toBe('todo'))
    expect(await screen.findByText(/a tarefa dessa posição já mudou/)).toBeInTheDocument()
    expect(screen.getByTestId('fila-de-pedidos')).toHaveTextContent('deu erro')
  })

  it('o envio falhou (sem internet): desfaz o clique e avisa', async () => {
    await carregar()
    render(<FilaDePedidos />)
    useHubStore.getState().setTaskStatusLocal('omega', 'omega:task:0', 'done')
    c.falharProxima('inserirComando', new ErroNuvem('permissao', 'Esta conta não tem permissão para isso.'))
    await expect(
      api.patchTask({ projectId: 'omega', taskId: 'omega:task:0', tituloEsperado: tarefa().title, status: 'done' }),
    ).rejects.toBeInstanceOf(ApErro)
    await waitFor(() => expect(tarefa().status).toBe('todo'))
    expect(await screen.findByText(/Não enviei o pedido/)).toBeInTheDocument()
  })

  it('quando a leitura nova já traz o valor, a edição some sozinha (o servidor alcançou)', async () => {
    await carregar()
    useHubStore.getState().setTaskStatusLocal('omega', 'omega:task:0', 'done')
    await api.patchTask({ projectId: 'omega', taskId: 'omega:task:0', tituloEsperado: tarefa().title, status: 'done' })
    const hub = c.banco.snapshot.get('/api/data')!.dados as { projects: { id: string; tasks: { id: string; status: string }[] }[] }
    hub.projects.find((p) => p.id === 'omega')!.tasks[0].status = 'done'
    c.subir('/api/data', hub, new Date(Date.now() + 1000).toISOString())
    await (await import('../lib/nuvem/sessao.ts')).leitorAtual().atualizar()
    await useHubStore.getState().refresh()
    expect(useHubStore.getState().edicoes).toHaveLength(0)
    expect(tarefa().status).toBe('done')
  })
})

describe('Ajustes: pausar e modo por projeto funcionam online como pedido; o resto diz «só no PC»', () => {
  it('pausar entra na fila, desabilita e mostra o andamento; o tempo do ciclo é «só no PC»', async () => {
    useAutopilotStore.setState({ online: true })
    render(<AjustesAutopilot />)
    expect(await screen.findByText(/o tempo entre os ciclos/)).toBeInTheDocument()
    expect(screen.getByTestId('so-no-pc')).toBeInTheDocument()
    expect(screen.queryByLabelText('Segundos entre ciclos')).toBeNull()
    expect(screen.queryByText(/Senha da API/)).toBeNull()
    const pausar = await screen.findByRole('button', { name: /Pausar o daemon/ })
    fireEvent.click(pausar)
    await waitFor(() => expect(c.banco.comandos[0]).toMatchObject({ tipo: 'hub', nome: 'config', args: { pausado: true } }))
    expect(await screen.findByRole('button', { name: /Retomar o daemon/ })).toBeDisabled()
    expect(screen.getByTestId('pedido-config')).toHaveTextContent('na fila')
    c.andar(c.banco.comandos[0].id, 'feito')
    await act(() => useComandosStore.getState().atualizar())
    await waitFor(() => expect(screen.getByTestId('pedido-config')).toHaveTextContent('feito'))
  })

  it('trocar o modo de um projeto vira pedido com o modo certo', async () => {
    useAutopilotStore.setState({ online: true })
    render(<AjustesAutopilot />)
    fireEvent.change(await screen.findByLabelText('Modo de beta'), { target: { value: 'observar' } })
    await waitFor(() => expect(c.banco.comandos[0].args).toEqual({ modos: { beta: 'observar' } }))
  })
})

describe('A faixa do topo', () => {
  const agora = Date.parse('2026-11-30T22:00:00-03:00')
  const min = (n: number) => new Date(agora - n * 60_000).toISOString()

  it('PC fora há mais de 3 min: «Produção lida há N min — o PC do Alex está desligado ou sem internet» (N = idade da leitura)', () => {
    const l = linhasDaFaixa({ temBatimento: true, visto_em: min(8), ultimo_tick: min(9), pausado: false }, true, agora)
    expect(l).toHaveLength(1)
    expect(l[0].texto).toBe('Produção lida há 9 min — o PC do Alex está desligado ou sem internet')
  })

  it('PC enviando mas a leitura velha: diz a idade REAL da leitura, não uma hora nova', () => {
    const l = linhasDaFaixa({ temBatimento: true, visto_em: min(1), ultimo_tick: min(40), pausado: false }, true, agora)
    expect(l[0].texto).toMatch(/ligado, mas a produção só foi lida há 40 min/)
  })

  it('sem batimento nenhum: «o PC ainda não enviou nada»; tudo em dia: nenhuma faixa', () => {
    expect(linhasDaFaixa({ temBatimento: false, visto_em: null, ultimo_tick: null, pausado: false }, true, agora)[0].texto).toMatch(/O PC ainda não enviou nada/)
    expect(linhasDaFaixa({ temBatimento: true, visto_em: min(1), ultimo_tick: min(1), pausado: false }, true, agora)).toEqual([])
  })

  it('horas e dias em palavras simples; pausado e sem internet também avisam', () => {
    expect(linhasDaFaixa({ temBatimento: true, visto_em: min(300), ultimo_tick: min(300), pausado: false }, true, agora)[0].texto).toMatch(/há 5 h/)
    expect(linhasDaFaixa({ temBatimento: true, visto_em: min(1), ultimo_tick: min(1), pausado: true }, true, agora)[0].texto).toMatch(/pausado/)
    // o texto diz a verdade: pausado não começa nada sozinho, mas o clique do site ainda roda
    const pausado = linhasDaFaixa({ temBatimento: true, visto_em: min(1), ultimo_tick: min(1), pausado: true }, true, agora)[0].texto
    expect(pausado).toMatch(/não começa nada sozinho/)
    expect(pausado).toMatch(/clicar no site ou no painel roda/)
    expect(pausado).not.toMatch(/não dispara nada/)
    expect(linhasDaFaixa(null, false, agora)[0].texto).toMatch(/Sem internet/)
  })

  it('aparece na tela com role=status', () => {
    useNuvemStore.setState({ pulso: { temBatimento: true, visto_em: new Date(Date.now() - 20 * 60_000).toISOString(), ultimo_tick: new Date(Date.now() - 22 * 60_000).toISOString(), pausado: false } })
    render(<FaixaNuvem />)
    expect(screen.getByRole('status')).toHaveTextContent('Produção lida há 22 min')
  })
})

describe('Sessão', () => {
  it('«Entrar»: e-mail e senha com rótulo; «esqueci a senha» manda falar com o Alex', () => {
    useNuvemStore.setState({ status: 'sem-sessao', aviso: null })
    render(<EntrarView />)
    expect(screen.getByLabelText('E-mail')).toBeRequired()
    expect(screen.getByLabelText('Senha')).toHaveAttribute('type', 'password')
    fireEvent.click(screen.getByRole('button', { name: 'Esqueci a senha' }))
    expect(screen.getByTestId('esqueci-senha')).toHaveTextContent('Fale com o Alex')
    expect(screen.queryByText(/cadastr|criar conta/i)).toBeNull()
  })

  it('senha errada: mensagem simples; entrar certo leva ao hub', async () => {
    useNuvemStore.setState({ status: 'sem-sessao', aviso: null })
    c.emitirSessao(null, 'SIGNED_OUT')
    await useNuvemStore.getState().iniciar(async () => c)
    render(<EntrarView />)
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'person_b@exemplo.com' } })
    fireEvent.change(screen.getByLabelText('Senha'), { target: { value: 'errada' } })
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }))
    expect(await screen.findByText('E-mail ou senha incorretos.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Senha'), { target: { value: SENHA_EXEMPLO } })
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }))
    await waitFor(() => expect(useNuvemStore.getState().status).toBe('ok'))
    expect(pessoaAtual()).toMatchObject({ id: PESSOA_B.id, nome: 'Sam', apelidos: ['a sócia'] })
  })

  it('entrou mas não está em pessoas: «sua conta ainda não foi liberada» + Sair', async () => {
    c.emitirSessao(null, 'SIGNED_OUT')
    await useNuvemStore.getState().iniciar(async () => c)
    await useNuvemStore.getState().entrar('visitante@exemplo.com', SENHA_EXEMPLO)
    expect(useNuvemStore.getState().status).toBe('nao-liberada')
    render(<NaoLiberadaView />)
    expect(screen.getByRole('heading')).toHaveTextContent(/ainda não foi liberada/)
    fireEvent.click(screen.getByRole('button', { name: 'Sair' }))
    await waitFor(() => expect(useNuvemStore.getState().status).toBe('sem-sessao'))
    expect(c.sessaoAtual()).toBeNull()
  })

  it('sair apaga tudo da memória: leitura, pedidos, hub, autopilot, pessoa', async () => {
    await useHubStore.getState().load()
    await useAutopilotStore.getState().carregar()
    await ap.acao('escrita_final_ok', { projeto: 'gamma', item: 'H.009' })
    expect(useAutopilotStore.getState().inbox).not.toBeNull()
    expect(useHubStore.getState().data.projects.length).toBeGreaterThan(0)
    expect(Object.keys(useComandosStore.getState().lista)).toHaveLength(1)
    await useNuvemStore.getState().sair()
    expect(useAutopilotStore.getState().inbox).toBeNull()
    expect(useAutopilotStore.getState().estado).toBeNull()
    expect(useHubStore.getState().data.projects).toHaveLength(0)
    expect(useHubStore.getState().servidor.projects).toHaveLength(0)
    expect(Object.keys(useComandosStore.getState().lista)).toHaveLength(0)
    expect(pessoaAtual()).toBeNull()
    const guardado = Object.keys(localStorage).map((k) => localStorage.getItem(k) ?? '')
    expect(guardado.join('')).not.toMatch(/Projeto Beta|rios mais longos|escrita_final_ok/)
  })

  it('sessão vencida volta à tela de entrada UMA vez, sem laço de erro', async () => {
    await useNuvemStore.getState().iniciar(async () => c) // a sessão da Sam já existe: entra direto
    expect(useNuvemStore.getState().status).toBe('ok')
    const voltas = vi.fn()
    const parar = useNuvemStore.subscribe((s, antes) => {
      if (s.status === 'sem-sessao' && antes.status !== 'sem-sessao') voltas()
    })
    c.emitirSessao(null, 'TOKEN_REFRESH_FAILED')
    c.emitirSessao(null, 'SIGNED_OUT')
    useNuvemStore.getState().sessaoExpirou()
    parar()
    expect(useNuvemStore.getState().status).toBe('sem-sessao')
    expect(useNuvemStore.getState().aviso).toMatch(/sessão venceu/)
    expect(voltas).toHaveBeenCalledTimes(1)
    expect(pessoaAtual()).toBeNull()
  })

  it('o pedido que volta com «sessão vencida» derruba para a entrada e o ap devolve 401', async () => {
    c.falharProxima('lerSnapshot', new ErroNuvem('sessao', 'Sua sessão venceu. Entre de novo.'))
    await expect(ap.pendencias()).rejects.toMatchObject({ status: 401 })
    expect(useNuvemStore.getState().status).toBe('sem-sessao')
  })

  it('chave secreta no site: não abre e explica; nenhum cliente é criado', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://exemplo.supabase.co')
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'sb_secret_abcdefghijklmnop')
    await expect(abrirClienteDoSite()).rejects.toThrow(/chave SECRETA/)
    const aberto = vi.fn(async () => c)
    useNuvemStore.getState().zerarInicio()
    await useNuvemStore.getState().iniciar(abrirClienteDoSite)
    expect(aberto).not.toHaveBeenCalled()
    expect(useNuvemStore.getState().status).toBe('configuracao-invalida')
    render(<ConfiguracaoInvalidaView motivo={useNuvemStore.getState().erroConfig ?? ''} />)
    expect(screen.getByTestId('config-invalida')).toHaveTextContent(/SECRETA/)
  })
})
