import {
  ErroNuvem,
  type AndamentoComando,
  type Batimento,
  type ClienteNuvem,
  type Comando,
  type EscopoLinks,
  type LinhaLink,
  type LinhaSnapshot,
  type MetaSnapshot,
  type NovoComando,
  type Pessoa,
  type SessaoNuvem,
} from '../lib/nuvem/tipos.ts'
import { ehAprovacaoDuravel } from '../lib/nuvem/visto.ts'
import type { LinhaDono } from '../lib/donos.ts'
import type { LinhaFeito, LinhaProcesso } from '../lib/processos.ts'

/**
 * Um Supabase de mentira, em memória, que obedece às MESMAS regras do banco real (supabase/migrations/0001_base.sql):
 *  · só a pessoa que está em `pessoas` lê alguma coisa (logado estranho recebe tudo vazio);
 *  · o comando só entra com `criado_por` = quem está logado, nascendo `pendente`, e só com as colunas permitidas;
 *  · o cliente nunca atualiza nem apaga comando.
 * Serve ao Vitest (a camada de dados, as telas) e ao modo demonstração (`npm run dev:nuvem`). Nada aqui fala com a rede.
 */

export interface ContaFalsa {
  email: string
  senha: string
  userId: string
}

export interface ChamadaFalsa {
  metodo: string
  args: unknown[]
}

export interface ClienteFalso extends ClienteNuvem {
  /** tudo o que o «banco» guarda */
  banco: {
    snapshot: Map<string, LinhaSnapshot>
    batimento: Batimento | null
    pessoas: Pessoa[]
    comandos: Comando[]
    contas: ContaFalsa[]
    links: LinhaLink[]
    /** a tabela `donos` (0002_donos_processos.sql) */
    donos: LinhaDono[]
    /** as tabelas dos processos da empresa (0002_donos_processos.sql) */
    processos: LinhaProcesso[]
    feitos: LinhaFeito[]
  }
  chamadas: ChamadaFalsa[]
  /** bytes de `dados` que saíram do «banco» (a medida do que a saída de rede gastaria) */
  bytesLidos: () => number
  /** o PC subindo/atualizando uma chave */
  subir: (chave: string, dados: unknown, atualizadoEm?: string) => void
  apagar: (chave: string) => void
  /** o PC subindo/apagando uma linha da tabela `links` */
  subirLink: (l: LinhaLink) => void
  apagarLink: (projeto: string, item: string, nome: string) => void
  baterCoracao: (vistoEm: string, daemon?: 'solto' | 'pausado') => void
  /** o PC andando com um pedido */
  andar: (id: number, status: Comando['status'], mensagem?: string | null) => void
  /** a PRÓXIMA chamada a este método falha com este erro (uma vez) */
  falharProxima: (metodo: string, erro: ErroNuvem) => void
  /** a próxima inserção chega ao banco MAS a resposta se perde (a rede cai na volta) */
  perderRespostaDaProximaInsercao: () => void
  /** segura as chamadas ao método até `soltar()` */
  segurar: (metodo: string) => { soltar: () => void }
  /** força o evento de sessão (vencer/sair em outro lugar) */
  emitirSessao: (s: SessaoNuvem | null, evento: string) => void
  sessaoAtual: () => SessaoNuvem | null
}

const COLUNAS_PERMITIDAS = new Set(['criado_por', 'tipo', 'nome', 'projeto', 'item', 'args', 'status'])

export function criarClienteFalso(
  inicial: Partial<ClienteFalso['banco']> & { sessao?: SessaoNuvem | null } = {},
): ClienteFalso {
  const banco: ClienteFalso['banco'] = {
    snapshot: inicial.snapshot ?? new Map(),
    batimento: inicial.batimento ?? null,
    pessoas: inicial.pessoas ?? [],
    comandos: inicial.comandos ?? [],
    contas: inicial.contas ?? [],
    links: inicial.links ?? [],
    donos: inicial.donos ?? [],
    processos: inicial.processos ?? [],
    feitos: inicial.feitos ?? [],
  }
  let sessao: SessaoNuvem | null = inicial.sessao ?? null
  const ouvintes = new Set<(s: SessaoNuvem | null, e: string) => void>()
  const chamadas: ChamadaFalsa[] = []
  const falhas = new Map<string, ErroNuvem>()
  const seguros = new Map<string, Promise<void>>()
  let perderResposta = false
  let bytes = 0
  let proximoId = banco.comandos.reduce((m, c) => Math.max(m, c.id), 0) + 1

  const ehPessoa = () => !!sessao && banco.pessoas.some((p) => p.id === sessao!.userId)
  const emitir = (s: SessaoNuvem | null, e: string) => {
    for (const cb of [...ouvintes]) cb(s, e)
  }

  async function entrada(metodo: string, args: unknown[]) {
    chamadas.push({ metodo, args })
    const seguro = seguros.get(metodo)
    if (seguro) await seguro
    const f = falhas.get(metodo)
    if (f) {
      falhas.delete(metodo)
      throw f
    }
  }

  const RLS = () => new ErroNuvem('permissao', 'Esta conta não tem permissão para isso.')

  const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

  let uuidN = 0
  const novoUuid = () => `00000000-0000-4000-9000-${String(++uuidN).padStart(12, '0')}`
  /**
   * Os CHECKs e o gatilho da tabela `processos` (0002): enumerações, cadência, link, «quem» só do terceirizado, «parou» só do
   * automático (e a hora dele é a de agora, ou a que já estava). Quebrar um CHECK = erro do banco.
   */
  const comoLinhaDeProcesso = (c: Partial<LinhaProcesso>, antes: LinhaProcesso | null) => {
    const ruim = () => new ErroNuvem('outro', 'Não deu certo agora. Tente de novo em instantes.')
    const area = String(c.area ?? '').trim()
    const nome = String(c.nome ?? '').trim()
    const quem = (c.quem ?? '').toString().trim() || null
    const instrucao = String(c.instrucao ?? '')
    const link = c.link ?? null
    const dia = c.dia ?? null
    const prazo = c.prazo ?? null
    if (area.length < 1 || area.length > 80 || nome.length < 1 || nome.length > 200 || instrucao.length > 4000) throw ruim()
    if (link !== null && (link.length > 2000 || !/^https?:\/\//i.test(link))) throw ruim()
    if (!['person_a', 'person_b', 'terceiro', 'auto', 'ambos'].includes(String(c.dono)) || !['person_a', 'person_b'].includes(String(c.responsavel))) throw ruim()
    if (c.dono === 'terceiro' && !quem) throw ruim()
    const diaOk = (a: number, b: number) => dia !== null && Number.isInteger(dia) && dia >= a && dia <= b
    const cadOk =
      (c.cadencia === 'diaria' && dia === null && prazo === null) ||
      (c.cadencia === 'semanal' && diaOk(1, 7) && prazo === null) ||
      (c.cadencia === 'mensal' && diaOk(1, 31) && prazo === null) ||
      (c.cadencia === 'avulsa' && dia === null && prazo !== null && /^\d{4}-\d{2}-\d{2}$/.test(prazo))
    if (!cadOk) throw ruim()
    const parou = c.dono === 'auto' && c.parou_em ? (antes?.parou_em ?? new Date().toISOString()) : null
    return {
      area,
      nome,
      instrucao,
      link,
      dono: c.dono as LinhaProcesso['dono'],
      quem: c.dono === 'terceiro' ? quem : null,
      responsavel: c.responsavel as LinhaProcesso['responsavel'],
      cadencia: c.cadencia as LinhaProcesso['cadencia'],
      dia,
      prazo,
      ativo: c.ativo ?? true,
      parou_em: parou,
    }
  }

  const falso: ClienteFalso = {
    banco,
    chamadas,
    bytesLidos: () => bytes,

    async sessao() {
      await entrada('sessao', [])
      return sessao
    },
    aoMudarSessao(cb) {
      ouvintes.add(cb)
      return () => ouvintes.delete(cb)
    },
    async entrar(email, senha) {
      await entrada('entrar', [email])
      const conta = banco.contas.find((c) => c.email === email.trim().toLowerCase() && c.senha === senha)
      if (!conta) throw new ErroNuvem('credenciais', 'E-mail ou senha incorretos.')
      sessao = { userId: conta.userId, email: conta.email }
      emitir(sessao, 'SIGNED_IN')
    },
    async sair() {
      await entrada('sair', [])
      sessao = null
      emitir(null, 'SIGNED_OUT')
    },
    async pessoas() {
      await entrada('pessoas', [])
      if (!ehPessoa()) return []
      return clone(banco.pessoas)
    },
    async metaSnapshot(chaves) {
      await entrada('metaSnapshot', [chaves])
      if (!ehPessoa()) return []
      const out: MetaSnapshot[] = []
      for (const c of chaves) {
        const l = banco.snapshot.get(c)
        if (l) out.push({ chave: l.chave, atualizado_em: l.atualizado_em })
      }
      return out
    },
    async lerSnapshot(chaves) {
      await entrada('lerSnapshot', [chaves])
      if (!ehPessoa()) return []
      const out: LinhaSnapshot[] = []
      for (const c of chaves) {
        const l = banco.snapshot.get(c)
        if (l) {
          bytes += JSON.stringify(l.dados).length
          out.push(clone(l))
        }
      }
      return out
    },
    async batimento() {
      await entrada('batimento', [])
      if (!ehPessoa()) return null
      return banco.batimento ? { ...banco.batimento } : null
    },
    async lerLinks(escopo: EscopoLinks) {
      await entrada('lerLinks', [escopo])
      if (!ehPessoa()) return []
      return clone(banco.links.filter((l) => ('hub' in escopo ? l.item === '' : l.projeto === escopo.projeto && l.item !== '')))
    },
    async lerDonos() {
      await entrada('lerDonos', [])
      if (!ehPessoa()) return []
      return clone([...banco.donos].sort((a, b) => a.projeto.localeCompare(b.projeto) || a.etapa.localeCompare(b.etapa)))
    },
    async gravarDonos(linhas) {
      await entrada('gravarDonos', [linhas])
      if (!sessao || !ehPessoa()) throw RLS()
      // os CHECKs e o gatilho da tabela: tudo ou nada; `quem`/`prazo_dias` só existem para terceirizado; autor e hora são do banco
      for (const l of linhas) {
        const quem = (l.quem ?? '').trim()
        const ruim =
          !l.projeto.trim() ||
          !l.etapa.trim() ||
          !['person_a', 'person_b', 'terceiro', 'auto'].includes(l.dono) ||
          !['person_a', 'person_b'].includes(l.responsavel) ||
          (l.dono === 'terceiro' && !quem) ||
          (l.dono === 'terceiro' && l.prazo_dias !== null && (!Number.isInteger(l.prazo_dias) || l.prazo_dias < 1 || l.prazo_dias > 365))
        if (ruim) throw new ErroNuvem('outro', 'Não deu certo agora. Tente de novo em instantes.')
      }
      const agora = new Date().toISOString()
      for (const l of linhas) {
        const terceiro = l.dono === 'terceiro'
        const nova: LinhaDono = {
          projeto: l.projeto,
          etapa: l.etapa,
          dono: l.dono,
          quem: terceiro ? (l.quem ?? '').trim() : null,
          prazo_dias: terceiro ? l.prazo_dias : null,
          responsavel: l.responsavel,
          atualizado_por: sessao.userId,
          atualizado_em: agora,
        }
        const i = banco.donos.findIndex((x) => x.projeto === l.projeto && x.etapa === l.etapa)
        if (i >= 0) banco.donos[i] = nova
        else banco.donos.push(nova)
      }
    },
    async apagarDonos(projetos, etapa) {
      await entrada('apagarDonos', [projetos, etapa])
      if (!sessao || !ehPessoa()) throw RLS()
      banco.donos = banco.donos.filter((x) => !(x.etapa === etapa && projetos.includes(x.projeto)))
    },
    async lerProcessos() {
      await entrada('lerProcessos', [])
      if (!ehPessoa()) return []
      return clone([...banco.processos].sort((a, b) => a.area.localeCompare(b.area) || a.nome.localeCompare(b.nome)))
    },
    async lerFeitos() {
      await entrada('lerFeitos', [])
      if (!ehPessoa()) return []
      return clone([...banco.feitos].sort((a, b) => (a.processo_id + a.periodo).localeCompare(b.processo_id + b.periodo)))
    },
    async criarProcesso(c) {
      await entrada('criarProcesso', [c])
      if (!sessao || !ehPessoa()) throw RLS()
      const linha = comoLinhaDeProcesso(c, null)
      if (banco.processos.some((x) => x.area === linha.area && x.nome === linha.nome)) throw new ErroNuvem('outro', 'Já existe um processo com este nome nesta área.')
      banco.processos.push({ ...linha, id: novoUuid(), atualizado_por: sessao.userId, atualizado_em: new Date().toISOString() })
    },
    async mudarProcesso(id, c) {
      await entrada('mudarProcesso', [id, c])
      if (!sessao || !ehPessoa()) throw RLS()
      const antes = banco.processos.find((x) => x.id === id)
      if (!antes) throw RLS() // o UPDATE não achou linha: o banco responde «nada gravado»
      const linha = comoLinhaDeProcesso({ ...antes, ...c }, antes)
      if (banco.processos.some((x) => x.id !== id && x.area === linha.area && x.nome === linha.nome)) throw new ErroNuvem('outro', 'Já existe um processo com este nome nesta área.')
      Object.assign(antes, linha, { atualizado_por: sessao.userId, atualizado_em: new Date().toISOString() })
    },
    async apagarProcesso(id) {
      await entrada('apagarProcesso', [id])
      if (!sessao || !ehPessoa()) throw RLS()
      if (banco.feitos.some((f) => f.processo_id === id)) throw new ErroNuvem('outro', 'Este processo já tem histórico de «feito»: pause em vez de apagar.')
      banco.processos = banco.processos.filter((x) => x.id !== id)
    },
    async marcarFeito(f) {
      await entrada('marcarFeito', [f])
      if (!sessao || !ehPessoa()) throw RLS()
      const nota = (f.nota ?? '').trim() || null
      const periodoOk = /^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/.test(f.periodo) || /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/.test(f.periodo)
      if (!periodoOk || (nota !== null && nota.length > 1000) || !banco.processos.some((x) => x.id === f.processo_id)) {
        throw new ErroNuvem('outro', 'Não deu certo agora. Tente de novo em instantes.')
      }
      const nova: LinhaFeito = { processo_id: f.processo_id, periodo: f.periodo, feito_por: sessao.userId, feito_em: new Date().toISOString(), nota }
      const i = banco.feitos.findIndex((x) => x.processo_id === f.processo_id && x.periodo === f.periodo)
      if (i >= 0) banco.feitos[i] = nova
      else banco.feitos.push(nova)
    },
    async desmarcarFeito(processoId, periodo) {
      await entrada('desmarcarFeito', [processoId, periodo])
      if (!sessao || !ehPessoa()) throw RLS()
      banco.feitos = banco.feitos.filter((x) => !(x.processo_id === processoId && x.periodo === periodo))
    },
    async inserirComando(c: NovoComando & { criado_por: string }) {
      await entrada('inserirComando', [c])
      if (!sessao || !ehPessoa()) throw new ErroNuvem('permissao', 'Esta conta não tem permissão para isso.')
      for (const k of Object.keys(c)) {
        if (!COLUNAS_PERMITIDAS.has(k)) throw new ErroNuvem('permissao', `coluna sem permissão: ${k}`)
      }
      if (c.criado_por !== sessao.userId) throw new ErroNuvem('permissao', 'Esta conta não tem permissão para isso.')
      const linha: Comando = {
        id: proximoId++,
        criado_por: c.criado_por,
        criado_em: new Date().toISOString(),
        tipo: c.tipo,
        nome: c.nome,
        projeto: c.projeto,
        item: c.item,
        args: clone(c.args),
        status: 'pendente',
        mensagem: null,
        executado_em: null,
      }
      banco.comandos.push(linha)
      if (perderResposta) {
        perderResposta = false
        throw new ErroNuvem('rede', 'Sem conexão com a internet. Tente de novo em instantes.', false)
      }
      return linha.id
    },
    async comandosRecentes(desdeISO, limite) {
      await entrada('comandosRecentes', [desdeISO, limite])
      if (!ehPessoa()) return []
      return clone(
        banco.comandos
          .filter((c) => c.criado_em >= desdeISO)
          .sort((a, b) => b.id - a.id)
          .slice(0, limite),
      )
    },
    async comandosDuraveisAbertos() {
      await entrada('comandosDuraveisAbertos', [])
      if (!ehPessoa()) return []
      return clone(
        banco.comandos
          .filter((c) => c.tipo === 'acao' && ehAprovacaoDuravel(c.nome) && (c.status === 'pendente' || c.status === 'executando'))
          .sort((a, b) => a.id - b.id)
          .slice(0, 100),
      )
    },
    async comandosNovos(depoisDoId) {
      await entrada('comandosNovos', [depoisDoId])
      if (!ehPessoa()) return []
      return clone(banco.comandos.filter((c) => c.id > depoisDoId).sort((a, b) => a.id - b.id))
    },
    async comandosPorId(ids) {
      await entrada('comandosPorId', [ids])
      if (!ehPessoa()) return []
      const out: AndamentoComando[] = []
      for (const c of banco.comandos) {
        if (ids.includes(c.id)) out.push({ id: c.id, status: c.status, mensagem: c.mensagem, executado_em: c.executado_em })
      }
      return out
    },
    async comandoIgual(p) {
      await entrada('comandoIgual', [p])
      if (!ehPessoa()) return null
      const achados = banco.comandos
        .filter(
          (c) =>
            c.id > p.depoisDoId &&
            c.criado_por === p.criado_por &&
            c.tipo === p.tipo &&
            c.nome === p.nome &&
            c.projeto === p.projeto &&
            c.item === p.item,
        )
        .sort((a, b) => b.id - a.id)
      return achados[0] ? clone(achados[0]) : null
    },

    subir(chave, dados, atualizadoEm) {
      banco.snapshot.set(chave, { chave, dados: clone(dados), atualizado_em: atualizadoEm ?? new Date().toISOString() })
    },
    apagar(chave) {
      banco.snapshot.delete(chave)
    },
    subirLink(l) {
      banco.links = banco.links.filter((x) => !(x.projeto === l.projeto && x.item === l.item && x.nome === l.nome))
      banco.links.push(clone(l))
    },
    apagarLink(projeto, item, nome) {
      banco.links = banco.links.filter((x) => !(x.projeto === projeto && x.item === item && x.nome === nome))
    },
    baterCoracao(vistoEm, daemon = 'solto') {
      banco.batimento = { visto_em: vistoEm, daemon, versao: '1.12.0' }
    },
    andar(id, status, mensagem = null) {
      const c = banco.comandos.find((x) => x.id === id)
      if (!c) return
      c.status = status
      c.mensagem = mensagem
      if (status === 'feito' || status === 'erro') c.executado_em = new Date().toISOString()
    },
    falharProxima(metodo, erro) {
      falhas.set(metodo, erro)
    },
    perderRespostaDaProximaInsercao() {
      perderResposta = true
    },
    segurar(metodo) {
      let solta!: () => void
      seguros.set(
        metodo,
        new Promise<void>((r) => {
          solta = r
        }),
      )
      return {
        soltar: () => {
          seguros.delete(metodo)
          solta()
        },
      }
    },
    emitirSessao(s, evento) {
      sessao = s
      emitir(s, evento)
    },
    sessaoAtual: () => sessao,
  }
  return falso
}
