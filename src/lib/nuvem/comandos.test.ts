import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { criarClienteFalso, type ClienteFalso } from '../../dev/clienteFalso.ts'
import { PESSOA_B, PESSOA_A } from '../../dev/dadosExemplo.ts'
import { chaveDe, estaAberto, useComandosStore } from './comandos.ts'
import { Leitor } from './leitor.ts'
import { definirCliente, definirPessoa } from './sessao.ts'
import { ErroNuvem } from './tipos.ts'

let c: ClienteFalso

const ACAO = { tipo: 'acao', nome: 'escrita_final_ok', projeto: 'gamma', item: 'H.009', args: {} } as const

beforeEach(() => {
  c = criarClienteFalso({
    pessoas: [PESSOA_B, PESSOA_A],
    sessao: { userId: PESSOA_B.id, email: 'person_b@exemplo.com' },
  })
  definirCliente(c, new Leitor(c))
  definirPessoa(PESSOA_B)
  useComandosStore.getState().limpar()
})
afterEach(() => {
  useComandosStore.getState().limpar()
  definirCliente(null, null)
  definirPessoa(null)
})

const inserts = () => c.chamadas.filter((x) => x.metodo === 'inserirComando')

describe('contrato: o site manda SÓ {criado_por, tipo, nome, projeto, item, args}', () => {
  it('as colunas do insert são exatamente essas, com o id da sessão', async () => {
    await useComandosStore.getState().enviar({ ...ACAO, args: { fala: 'ok' } })
    const linha = inserts()[0].args[0] as Record<string, unknown>
    expect(Object.keys(linha).sort()).toEqual(['args', 'criado_por', 'item', 'nome', 'projeto', 'tipo'])
    expect(linha.criado_por).toBe(PESSOA_B.id)
    expect(c.banco.comandos[0]).toMatchObject({ status: 'pendente', mensagem: null, executado_em: null })
  })
})

describe('um clique = um pedido', () => {
  it('duplo clique (dois envios no mesmo instante) insere UMA vez e os dois recebem o mesmo pedido', async () => {
    const [a, b] = await Promise.all([useComandosStore.getState().enviar(ACAO), useComandosStore.getState().enviar(ACAO)])
    expect(inserts()).toHaveLength(1)
    expect(a.id).toBe(b.id)
  })

  it('enquanto o pedido está na fila, clicar de novo não insere outro', async () => {
    const a = await useComandosStore.getState().enviar(ACAO)
    const b = await useComandosStore.getState().enviar(ACAO)
    expect(inserts()).toHaveLength(1)
    expect(b.id).toBe(a.id)
  })

  it('depois de «feito», o mesmo botão pode ser pedido de novo', async () => {
    const a = await useComandosStore.getState().enviar(ACAO)
    c.andar(a.id, 'feito')
    await useComandosStore.getState().atualizar()
    await useComandosStore.getState().atualizar()
    const b = await useComandosStore.getState().enviar(ACAO)
    expect(b.id).not.toBe(a.id)
    expect(inserts()).toHaveLength(2)
  })

  it('duas tarefas diferentes andam em paralelo; a mesma tarefa com o mesmo pedido não duplica', async () => {
    const t = (id: string, status: string) => ({
      tipo: 'hub' as const,
      nome: 'task_patch',
      projeto: 'proj_gamma',
      item: null,
      args: { taskId: id, titulo_esperado: 'x', status },
    })
    await Promise.all([
      useComandosStore.getState().enviar(t('a', 'done')),
      useComandosStore.getState().enviar(t('b', 'done')),
      useComandosStore.getState().enviar(t('a', 'done')),
    ])
    expect(inserts()).toHaveLength(2)
    expect(chaveDe(t('a', 'done'))).not.toBe(chaveDe(t('b', 'done')))
  })
})

describe('falhas', () => {
  it('sem internet no clique: mostra o erro, não insere e o botão fica liberado', async () => {
    c.falharProxima('inserirComando', new ErroNuvem('rede', 'Sem conexão com a internet. Tente de novo em instantes.', false))
    c.falharProxima('comandoIgual', new ErroNuvem('rede', 'x', false)) // a conferência também não chega
    await expect(useComandosStore.getState().enviar(ACAO)).rejects.toThrow(/Sem internet para confirmar/)
    // a conferência falhou: a chave fica travada até o próximo ciclo conferir
    expect(useComandosStore.getState().incertos[chaveDe(ACAO)]).toBeTruthy()
    await useComandosStore.getState().atualizar() // volta a rede: confere → não entrou → libera
    expect(useComandosStore.getState().incertos[chaveDe(ACAO)]).toBeUndefined()
    expect(c.banco.comandos).toHaveLength(0)
    const novo = await useComandosStore.getState().enviar(ACAO)
    expect(novo.status).toBe('pendente')
  })

  it('a resposta do envio se perde mas o pedido ENTROU: confere no banco e adota, sem duplicar', async () => {
    c.perderRespostaDaProximaInsercao()
    const adotado = await useComandosStore.getState().enviar(ACAO)
    expect(c.banco.comandos).toHaveLength(1)
    expect(adotado.id).toBe(c.banco.comandos[0].id)
    expect(inserts()).toHaveLength(1)
    // clicar de novo não duplica
    await useComandosStore.getState().enviar(ACAO)
    expect(c.banco.comandos).toHaveLength(1)
  })

  it('a resposta se perde, a conferência também falha: o pedido que entrou é achado no ciclo seguinte, sem duplicar', async () => {
    c.perderRespostaDaProximaInsercao()
    c.falharProxima('comandoIgual', new ErroNuvem('rede', 'x', false))
    await expect(useComandosStore.getState().enviar(ACAO)).rejects.toThrow(/Estou conferindo/)
    await expect(useComandosStore.getState().enviar(ACAO)).rejects.toThrow(/conferindo o pedido anterior/)
    await useComandosStore.getState().atualizar()
    expect(Object.values(useComandosStore.getState().lista)).toHaveLength(1)
    expect(c.banco.comandos).toHaveLength(1)
    expect(useComandosStore.getState().incertos[chaveDe(ACAO)]).toBeUndefined()
  })

  it('erro definitivo do servidor (sem permissão): propaga a frase e deixa o botão livre', async () => {
    definirPessoa({ ...PESSOA_B, id: 'outra-pessoa' }) // criado_por diferente da sessão: a RLS recusa
    await expect(useComandosStore.getState().enviar(ACAO)).rejects.toMatchObject({ codigo: 'permissao' })
    expect(useComandosStore.getState().incertos).toEqual({})
  })
})

describe('o estado vem do banco (recarregar a página, a outra pessoa)', () => {
  it('depois de recarregar (store zerada) o pedido que ainda está na fila volta com o status certo', async () => {
    const a = await useComandosStore.getState().enviar(ACAO)
    c.andar(a.id, 'executando')
    useComandosStore.getState().limpar() // a página recarregou: memória vazia
    await useComandosStore.getState().atualizar()
    const visto = useComandosStore.getState().lista[a.id]
    expect(visto.status).toBe('executando')
    expect(estaAberto(visto)).toBe(true)
    await expect(useComandosStore.getState().enviar(ACAO)).resolves.toMatchObject({ id: a.id }) // continua travado
  })

  it('o que a outra pessoa clicou aparece, e vira «feito» com a mensagem do PC', async () => {
    await useComandosStore.getState().atualizar() // carga inicial (vazia)
    c.banco.comandos.push({
      id: 50,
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
    await useComandosStore.getState().atualizar()
    expect(useComandosStore.getState().lista[50].criado_por).toBe(PESSOA_A.id)
    // o mesmo botão no mesmo item fica travado para ela também
    await useComandosStore.getState().enviar(ACAO)
    expect(inserts()).toHaveLength(0)
    c.andar(50, 'feito', 'ok')
    await useComandosStore.getState().atualizar()
    expect(useComandosStore.getState().lista[50]).toMatchObject({ status: 'feito', mensagem: 'ok' })
  })

  it('o ciclo de pedidos consulta só os abertos (barato), não a lista inteira', async () => {
    const a = await useComandosStore.getState().enviar(ACAO)
    await useComandosStore.getState().atualizar() // carga inicial
    c.chamadas.length = 0
    await useComandosStore.getState().atualizar()
    expect(c.chamadas.map((x) => x.metodo)).toEqual(['comandosNovos', 'comandosPorId'])
    expect(c.chamadas[1].args[0]).toEqual([a.id])
  })
})
