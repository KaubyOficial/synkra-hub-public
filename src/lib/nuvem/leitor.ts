import { corrigir, lerLeitura, type Leitura } from './corrigir.ts'
import type { Batimento, ClienteNuvem } from './tipos.ts'

/** A chave que diz a hora certa da leitura (muda a cada tick de verdade, ~0,5 KB). */
export const CHAVE_LEITURA = '/_leitura'

export class ChaveAusente extends Error {
  chave: string
  constructor(chave: string) {
    super(`sem leitura para ${chave}`)
    this.name = 'ChaveAusente'
    this.chave = chave
  }
}

interface Entrada {
  atualizado_em: string
  dados: unknown
}

type Espera = { res: (e: Entrada | null) => void; rej: (e: unknown) => void }

/**
 * Lê o `snapshot` do Supabase gastando pouco (o plano Free tem 5 GB de saída por mês):
 *
 *  · só se busca a chave que alguma tela pediu (`ler`); as outras ~150 nunca são baixadas;
 *  · a cada ciclo de 20 s a pergunta é «o `atualizado_em` mudou?» só das chaves já pedidas (~1 KB), e
 *    o `dados` só é baixado das que mudaram;
 *  · pedidos do mesmo instante viram uma consulta só.
 *
 * As horas de leitura são corrigidas por `/_leitura` (corrigir.ts) toda vez que se devolve uma resposta,
 * sem baixar nada de novo quando só a `_leitura` andou.
 */
export class Leitor {
  private cache = new Map<string, Entrada | null>()
  private desejadas = new Set<string>([CHAVE_LEITURA])
  private fila = new Map<string, Espera[]>()
  private agendado = false
  private emAndamento: Promise<boolean> | null = null
  private ouvintes = new Set<() => void>()
  /** undefined = ainda não perguntou; null = o PC ainda não enviou nada */
  private pulso: Batimento | null | undefined = undefined
  bytesBaixados = 0

  private cliente: ClienteNuvem

  constructor(cliente: ClienteNuvem) {
    this.cliente = cliente
  }

  ouvir(cb: () => void): () => void {
    this.ouvintes.add(cb)
    return () => this.ouvintes.delete(cb)
  }

  private avisar() {
    for (const cb of this.ouvintes) cb()
  }

  /** Pede a chave ao servidor (junta com os outros pedidos do mesmo instante). */
  private buscar(chave: string): Promise<Entrada | null> {
    return new Promise((res, rej) => {
      const espera = this.fila.get(chave) ?? []
      espera.push({ res, rej })
      this.fila.set(chave, espera)
      if (!this.agendado) {
        this.agendado = true
        setTimeout(() => void this.descarregar(), 0)
      }
    })
  }

  private async descarregar() {
    const pedidos = this.fila
    this.fila = new Map()
    this.agendado = false
    const chaves = [...pedidos.keys()]
    try {
      const linhas = await this.cliente.lerSnapshot(chaves)
      const porChave = new Map(linhas.map((l) => [l.chave, l]))
      for (const [chave, esperas] of pedidos) {
        const l = porChave.get(chave)
        const entrada: Entrada | null = l ? { atualizado_em: l.atualizado_em, dados: l.dados } : null
        if (l) this.bytesBaixados += JSON.stringify(l.dados).length
        this.cache.set(chave, entrada)
        for (const e of esperas) e.res(entrada)
      }
    } catch (erro) {
      for (const esperas of pedidos.values()) for (const e of esperas) e.rej(erro)
    }
  }

  private async bruta(chave: string): Promise<Entrada | null> {
    this.desejadas.add(chave)
    if (this.cache.has(chave)) return this.cache.get(chave) ?? null
    return this.buscar(chave)
  }

  /** A leitura do PC (hora certa de cada coisa). null = o PC nunca enviou. */
  async leitura(): Promise<Leitura | null> {
    const e = await this.bruta(CHAVE_LEITURA)
    return e ? lerLeitura(e.dados) : null
  }

  /** O que o PC disse que está vivo. null = ainda não enviou nada. */
  async batimento(): Promise<Batimento | null> {
    if (this.pulso === undefined) this.pulso = await this.cliente.batimento()
    return this.pulso
  }

  /** Último batimento já lido (sem rede). */
  batimentoAgora(): Batimento | null | undefined {
    return this.pulso
  }

  /** Resposta da chave com as horas corrigidas. Lança `ChaveAusente` se o PC não subiu essa chave. */
  async ler<T>(chave: string): Promise<T> {
    const [e, l] = await Promise.all([this.bruta(chave), this.leitura()])
    if (!e) throw new ChaveAusente(chave)
    return corrigir(chave, e.dados, l) as T
  }

  /** Pergunta ao servidor o que mudou e baixa só isso. Devolve se algo mudou (dados ou batimento). */
  atualizar(): Promise<boolean> {
    if (!this.emAndamento) {
      this.emAndamento = this.rodarAtualizacao().finally(() => {
        this.emAndamento = null
      })
    }
    return this.emAndamento
  }

  private async rodarAtualizacao(): Promise<boolean> {
    const chaves = [...this.desejadas]
    const [metas, pulso] = await Promise.all([this.cliente.metaSnapshot(chaves), this.cliente.batimento()])
    const noServidor = new Map(metas.map((m) => [m.chave, m.atualizado_em]))
    let mudou = false

    const mudaramOuNasceram: string[] = []
    for (const chave of chaves) {
      const atual = this.cache.get(chave)
      const novoEm = noServidor.get(chave)
      if (novoEm === undefined) {
        // sumiu do servidor (o PC apagou): a tela passa a dizer «só no PC»
        if (atual) {
          this.cache.set(chave, null)
          mudou = true
        }
      } else if (!atual || atual.atualizado_em !== novoEm) {
        mudaramOuNasceram.push(chave)
      }
    }
    if (mudaramOuNasceram.length) {
      const linhas = await this.cliente.lerSnapshot(mudaramOuNasceram)
      for (const l of linhas) {
        this.bytesBaixados += JSON.stringify(l.dados).length
        this.cache.set(l.chave, { atualizado_em: l.atualizado_em, dados: l.dados })
        mudou = true
      }
    }

    const antes = this.pulso
    this.pulso = pulso
    if (antes === undefined || antes?.visto_em !== pulso?.visto_em || antes?.daemon !== pulso?.daemon) mudou = true
    if (mudou) this.avisar()
    return mudou
  }

  /** Apaga tudo o que foi lido (ao sair). */
  limpar() {
    this.cache.clear()
    this.desejadas = new Set([CHAVE_LEITURA])
    this.fila.clear()
    this.pulso = undefined
    this.bytesBaixados = 0
  }
}
