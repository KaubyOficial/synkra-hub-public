import { create } from 'zustand'
import { clienteAtual, pessoaDaSessao } from './sessao.ts'
import { JANELA_RECENTES_MS, chaveDe, estaAberto, type ChaveComando } from './pedidos.ts'
import { ErroNuvem, type AndamentoComando, type Comando, type NovoComando } from './tipos.ts'

export * from './pedidos.ts'

/**
 * A fila de cliques (tabela `comandos`). O site insere; o PC executa e devolve `feito`/`erro` + mensagem.
 *
 * O que esta camada garante:
 *  · um clique = um pedido (duplo clique, ou o mesmo botão enquanto o anterior está na fila, não insere de novo);
 *  · o estado vem do BANCO: depois de recarregar a página, e para o que a outra pessoa clicou, o botão continua
 *    mostrando «na fila» / «executando» / «feito» / o erro;
 *  · se a resposta do envio se perder na rede, antes de liberar o botão confere no banco se o pedido entrou.
 */

const LIMITE_CARGA = 150

interface Incerto {
  novo: NovoComando
  depoisDoId: number
}

interface FalhaLocal {
  id: number
  texto: string
  quando: number
}

interface ComandosState {
  lista: Record<number, Comando>
  carregado: boolean
  /** pedidos cuja resposta se perdeu: a chave fica travada até conferir no banco */
  incertos: Record<ChaveComando, Incerto>
  /** erros que não chegaram a virar pedido (sem internet no clique) */
  falhas: FalhaLocal[]
  enviar: (novo: NovoComando) => Promise<Comando>
  atualizar: () => Promise<void>
  dispensarFalha: (id: number) => void
  limpar: () => void
}

const emVoo = new Map<ChaveComando, Promise<Comando>>()
let seqFalha = 1

const estadoInicial = () => ({ lista: {} as Record<number, Comando>, carregado: false, incertos: {}, falhas: [] as FalhaLocal[] })

function maiorId(lista: Record<number, Comando>): number {
  let m = 0
  for (const k of Object.keys(lista)) m = Math.max(m, Number(k))
  return m
}

export const useComandosStore = create<ComandosState>((set, get) => {
  function guardar(c: Comando) {
    set((s) => ({ lista: { ...s.lista, [c.id]: c } }))
  }

  function conferir(i: Incerto, criadoPor: string): Promise<Comando | null> {
    return clienteAtual().comandoIgual({
      criado_por: criadoPor,
      tipo: i.novo.tipo,
      nome: i.novo.nome,
      projeto: i.novo.projeto,
      item: i.novo.item,
      depoisDoId: i.depoisDoId,
    })
  }

  async function inserir(novo: NovoComando, chave: ChaveComando): Promise<Comando> {
    const pessoa = pessoaDaSessao()
    if (!pessoa) throw new ErroNuvem('sessao', 'Sua sessão venceu. Entre de novo.')
    const cliente = clienteAtual()
    const depoisDoId = maiorId(get().lista)
    try {
      const id = await cliente.inserirComando({ ...novo, criado_por: pessoa.id })
      const c: Comando = {
        ...novo,
        id,
        criado_por: pessoa.id,
        criado_em: new Date().toISOString(),
        status: 'pendente',
        mensagem: null,
        executado_em: null,
      }
      guardar(c)
      return c
    } catch (e) {
      const erro = e instanceof ErroNuvem ? e : new ErroNuvem('outro', 'Não deu certo agora. Tente de novo em instantes.')
      if (erro.definitivo) throw erro
      // A resposta se perdeu: o pedido PODE ter entrado. Confere antes de liberar o botão.
      const incerto: Incerto = { novo, depoisDoId }
      try {
        const achado = await conferir(incerto, pessoa.id)
        if (achado) {
          guardar(achado)
          return achado
        }
        throw erro // conferiu: não entrou, o botão pode ser clicado de novo
      } catch (e2) {
        if (e2 === erro) throw erro
        set((s) => ({ incertos: { ...s.incertos, [chave]: incerto } }))
        throw new ErroNuvem(
          'rede',
          'Sem internet para confirmar se o pedido foi enviado. Estou conferindo; o botão volta sozinho em instantes.',
          false,
        )
      }
    }
  }

  return {
    ...estadoInicial(),

    enviar(novo) {
      const chave = chaveDe(novo)
      const voo = emVoo.get(chave)
      if (voo) return voo // duplo clique: o mesmo envio
      const aberto = Object.values(get().lista).find((c) => estaAberto(c) && chaveDe(c) === chave)
      if (aberto) return Promise.resolve(aberto) // já está na fila
      if (get().incertos[chave]) {
        return Promise.reject(new ErroNuvem('rede', 'Ainda estou conferindo o pedido anterior. Espere um instante.', false))
      }
      const p = inserir(novo, chave)
        .catch((e: unknown) => {
          if (novo.tipo !== 'hub') throw e // botão e link mostram o erro no próprio lugar
          const texto = e instanceof Error ? e.message : 'Não deu certo agora.'
          set((s) => ({ falhas: [...s.falhas, { id: seqFalha++, texto, quando: Date.now() }].slice(-5) }))
          throw e
        })
        .finally(() => {
          emVoo.delete(chave)
        })
      emVoo.set(chave, p)
      return p
    },

    async atualizar() {
      const cliente = clienteAtual()
      const { lista, carregado } = get()
      if (!carregado) {
        const desde = new Date(Date.now() - JANELA_RECENTES_MS).toISOString()
        // As aprovações guardadas NÃO têm janela de 24 h: uma feita com o PC desligado há 3 dias continua «esperando o PC»
        // depois de recarregar, para quem a fez e para a outra pessoa. Vêm numa consulta própria, fora do filtro de «recentes».
        const [recentes, guardadas] = await Promise.all([cliente.comandosRecentes(desde, LIMITE_CARGA), cliente.comandosDuraveisAbertos()])
        set((s) => ({
          lista: { ...s.lista, ...Object.fromEntries([...recentes, ...guardadas].map((c) => [c.id, c])) },
          carregado: true,
        }))
      } else {
        const novos = await cliente.comandosNovos(maiorId(lista))
        const abertos = Object.values(lista)
          .filter(estaAberto)
          .map((c) => c.id)
          .filter((id) => !novos.some((n) => n.id === id))
        const andamento: AndamentoComando[] = await cliente.comandosPorId(abertos)
        set((s) => {
          const nova = { ...s.lista }
          for (const n of novos) nova[n.id] = n
          for (const a of andamento) {
            const atual = nova[a.id]
            if (atual) nova[a.id] = { ...atual, status: a.status, mensagem: a.mensagem, executado_em: a.executado_em }
          }
          return { lista: nova }
        })
      }

      // pedidos que ficaram em dúvida: acha o pedido (entrou) ou libera o botão (não entrou)
      const pessoa = pessoaDaSessao()
      if (pessoa) {
        for (const [chave, inc] of Object.entries(get().incertos)) {
          const achado = await conferir(inc, pessoa.id)
          set((s) => {
            const { [chave]: _fora, ...resto } = s.incertos
            void _fora
            return { incertos: resto, lista: achado ? { ...s.lista, [achado.id]: achado } : s.lista }
          })
        }
      }
    },

    dispensarFalha(id) {
      set((s) => ({ falhas: s.falhas.filter((f) => f.id !== id) }))
    },

    limpar() {
      emVoo.clear()
      set(estadoInicial())
    },
  }
})

