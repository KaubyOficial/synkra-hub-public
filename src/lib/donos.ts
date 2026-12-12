/**
 * Épico 09 · 09.2 — de quem é cada ETAPA, e o menu que troca isso no mapa. Funções puras (testadas sem DOM).
 *
 * A regra mora no PC (`autopilot/pessoas.py › efetivo_da_etapa`, que lê a tabela `donos` da nuvem) e sobe em cada nó do mapa
 * (`dono`, `trocado`, `pode_auto`). Aqui moram duas coisas:
 *   1. o ESPELHO da regra para o site, para o mapa mostrar o dono novo na hora — inclusive com o PC desligado, quando o
 *      último snapshot ainda traz o dono antigo (`sobreporDonos`). O espelho tem teste contra os mesmos casos do Python;
 *   2. o que o MENU oferece em cada tipo de etapa (`opcoesDoMenu`) e a validação do que se digita (`validarPedido`).
 *
 * A tabela `donos` guarda só a EXCEÇÃO por `(projeto, etapa)` (§4.1 do épico): sem linha vale o registro; apagar a linha =
 * «Voltar ao padrão».
 */
import type { ApFicha, ApGrafo, ApNo } from './autopilot.ts'
import { APELIDOS, NOME_PESSOA, PESSOAS_CHAVES, normalizar, type Dono, type PessoaChave, PESSOA_A, PESSOA_B } from './pessoa.ts'

/** os valores que a coluna `donos.dono` aceita (`auto` = «automático»; na tela vira o dono `maquina`) */
export type Escolha = PessoaChave | 'terceiro' | 'auto'
export const ESCOLHAS: Escolha[] = [PESSOA_A, PESSOA_B, 'terceiro', 'auto']

/** Uma linha da tabela `donos` como o site a lê. */
export interface LinhaDono {
  projeto: string
  etapa: string
  dono: Escolha
  quem: string | null
  prazo_dias: number | null
  responsavel: PessoaChave
  atualizado_por: string | null
  atualizado_em: string | null
}

/** O que o menu manda gravar (o banco carimba quem e quando; aqui vão só estes campos). */
export interface PedidoDono {
  /** um projeto (este canal) ou vários (os 6 canais): uma linha por projeto, a MESMA etapa */
  projetos: string[]
  etapa: string
  dono: Escolha
  /** só `terceiro` */
  quem: string | null
  /** só `terceiro`; null = sem cobrança */
  prazo_dias: number | null
  responsavel: PessoaChave
}

export type ResultadoDono = { ok: true } | { ok: false; motivo: string }

/**
 * Como o REGISTRO chama cada pessoa em `quem` (de `pessoas.json`, o mesmo arquivo que `autopilot/pessoas.py` lê; o PC confere a
 * tabela `pessoas` da nuvem contra o Python a cada subida). Só serve para achar o PADRÃO de uma etapa de `terceiro`.
 */
export { APELIDOS }

export function casaApelido(quem: string | null | undefined, apelido: string): boolean {
  const a = normalizar(apelido)
  const q = normalizar(quem ?? '')
  return !!a && !!q && ` ${q} `.includes(` ${a} `)
}

/** O dono que o REGISTRO dá a esta etapa (sem troca) — `dono_da_etapa` do Python. */
export function padraoDoNo(n: Pick<ApNo, 'ator' | 'fim' | 'quem'>): Dono {
  if (n.fim || !n.ator) return 'maquina'
  if (n.ator === 'humano') return PESSOA_A
  if (n.ator === 'terceiro') {
    if (!(n.quem ?? '').trim()) return 'maquina'
    return PESSOAS_CHAVES.find((c) => APELIDOS[c].some((ap) => casaApelido(n.quem, ap))) ?? 'terceiro'
  }
  return 'maquina'
}

export function ehLinhaDono(x: unknown): x is LinhaDono {
  if (!x || typeof x !== 'object') return false
  const l = x as Record<string, unknown>
  return (
    typeof l.projeto === 'string' &&
    typeof l.etapa === 'string' &&
    (ESCOLHAS as unknown[]).includes(l.dono) &&
    (l.responsavel === PESSOA_A || l.responsavel === PESSOA_B)
  )
}

/** O dono de UMA etapa depois da troca (espelho de `Efetivo` do Python). */
export interface EfetivoNo {
  dono: Dono
  padrao: Dono
  /** há uma linha em `donos` que VALE para esta etapa */
  trocado: boolean
  /** o `dono` da linha, ou null sem troca */
  escolha: Escolha | null
  quem: string
  prazo_dias: number | null
  responsavel: PessoaChave
  podeAuto: boolean
  /** a linha existe mas NÃO vale (motivo); a etapa fica no padrão */
  invalido: string
  atualizado_por: string | null
  atualizado_em: string | null
}

export function chaveDaLinha(projeto: string, etapa: string): string {
  return `${projeto}\u0000${etapa}`
}

export function indexarDonos(linhas: readonly LinhaDono[]): Map<string, LinhaDono> {
  const m = new Map<string, LinhaDono>()
  for (const l of linhas) m.set(chaveDaLinha(l.projeto, l.etapa), l)
  return m
}

/** `pode_auto` do nó: a etapa tem o que disparar (`acao` ou `auto_botao`). PC antigo (sem o campo) = não. */
export const podeAutoDoNo = (n: Pick<ApNo, 'pode_auto'>): boolean => n.pode_auto === true

export function efetivoDoNo(n: ApNo, linha: LinhaDono | undefined): EfetivoNo {
  const padrao = padraoDoNo(n)
  const base: EfetivoNo = {
    dono: padrao,
    padrao,
    trocado: false,
    escolha: null,
    quem: (n.quem ?? '').trim(),
    prazo_dias: null,
    responsavel: PESSOA_A,
    podeAuto: podeAutoDoNo(n),
    invalido: '',
    atualizado_por: null,
    atualizado_em: null,
  }
  if (!linha) return base
  const carimbo = { atualizado_por: linha.atualizado_por, atualizado_em: linha.atualizado_em }
  if (n.fim || !n.ator) return { ...base, ...carimbo, invalido: 'etapa final: ninguém espera nela, não tem dono para trocar' }
  if (linha.dono === 'auto' && !base.podeAuto) {
    return { ...base, ...carimbo, invalido: '«automático» não existe nesta etapa: ela não tem ação nem botão automático no registro' }
  }
  return {
    ...base,
    ...carimbo,
    dono: linha.dono === 'auto' ? 'maquina' : linha.dono,
    trocado: true,
    escolha: linha.dono,
    quem: linha.dono === 'terceiro' ? (linha.quem ?? '').trim() || base.quem : '',
    prazo_dias: linha.dono === 'terceiro' ? linha.prazo_dias : null,
    responsavel: linha.responsavel,
  }
}

/** O dono de uma FICHA (item) na etapa trocada — a mesma regra de `dono_do_item` do Python. */
export function donoDaFicha(f: Pick<ApFicha, 'fim' | 'parada' | 'rodando' | 'acao'>, ef: EfetivoNo): Dono {
  if (f.fim) return 'maquina'
  if (f.parada) {
    if (!ef.trocado) return PESSOA_A
    return ef.dono === PESSOA_A || ef.dono === PESSOA_B ? ef.dono : ef.responsavel
  }
  if (f.rodando || f.acao) return 'maquina'
  return ef.dono
}

export interface Sobreposto {
  grafo: ApGrafo
  /** quantas etapas mostram um dono diferente do que o ÚLTIMO snapshot do PC traz (a pendência delas só muda quando o PC ler) */
  divergentes: number
}

/** O modo do projeto a que a etapa pertence (o do mapa, ou o do ramo — a comunidade tem o seu). */
export function modoDoNo(g: Pick<ApGrafo, 'projeto' | 'modo' | 'ramos'>, n: Pick<ApNo, 'projeto'>): string {
  if (n.projeto === g.projeto) return g.modo
  return g.ramos.find((r) => r.projeto === n.projeto)?.modo ?? g.modo
}

/**
 * Põe a tabela `donos` por cima do mapa que o PC subiu: cada etapa (e a ficha que está nela) passa a mostrar o dono da
 * tabela. Com o PC ligado o snapshot alcança a tabela em até ~2 min e nada muda; com o PC desligado é o que faz o mapa
 * mostrar o dono novo. `linhas = null` (a tabela não pôde ser lida) devolve o mapa como veio.
 */
export function sobreporDonos(
  g: ApGrafo,
  linhas: readonly LinhaDono[] | null,
  ctx: { nomes?: Readonly<Record<string, string>>; daemonPausado?: boolean } = {},
): Sobreposto {
  if (!linhas) return { grafo: g, divergentes: 0 }
  const idx = indexarDonos(linhas)
  let divergentes = 0
  const porNo = new Map<string, EfetivoNo>()
  const nos = g.nos.map((n) => {
    const ef = efetivoDoNo(n, idx.get(chaveDaLinha(n.projeto, n.id)))
    porNo.set(n.id, ef)
    if (n.fim || !n.ator) return n
    if (ef.dono !== donoDoSnapshot(n) || ef.trocado !== (n.trocado === true)) divergentes += 1
    const aviso = ef.escolha === 'auto' ? situacaoAuto(modoDoNo(g, n), ctx.daemonPausado === true) : ''
    return {
      ...n,
      dono: ef.dono,
      quem: ef.dono === 'terceiro' ? ef.quem || null : ef.trocado ? null : (n.quem ?? null),
      trocado: ef.trocado,
      troca: ef.trocado ? fraseTrocado(ef, ctx.nomes ?? {}) : undefined,
      aviso_auto: aviso || undefined,
    }
  })
  const fichas = g.fichas.map((f) => {
    const ef = porNo.get(f.no)
    return ef ? { ...f, dono: donoDaFicha(f, ef) } : f
  })
  return { grafo: { ...g, nos, fichas }, divergentes }
}

/** O dono que o snapshot do PC diz para o nó (antes de qualquer sobreposição). */
function donoDoSnapshot(n: ApNo): Dono {
  return n.dono ?? padraoDoNo(n)
}

// ── o menu ──────────────────────────────────────────────────────────────────────────────────────────

/** A frase do «automático, mas não dispara» (a MESMA de `pessoas.situacao_auto`). "" = dispara. */
export function situacaoAuto(modo: string, daemonPausado: boolean): string {
  if (daemonPausado) return 'automático, mas não dispara: daemon pausado'
  if (modo !== 'autonomo') return `automático, mas não dispara: projeto em ${modo}`
  return ''
}

/** Por que «Automático» NÃO aparece nesta etapa (uma linha para quem lê). */
export function porQueSemAuto(n: Pick<ApNo, 'ator' | 'gate'>): string {
  if (n.ator === 'humano') {
    return n.gate
      ? 'Automático não vale aqui: este é um gate de uma pessoa sem botão automático no registro.'
      : 'Automático não vale aqui: esta etapa é de uma pessoa e não tem botão automático no registro.'
  }
  if (n.ator === 'terceiro') return 'Automático não vale aqui: esta etapa espera alguém de fora e não tem ação nem botão automático no registro.'
  return 'Automático não vale aqui: o registro não dá a esta etapa uma ação nem um botão automático para disparar.'
}

export interface OpcoesDoMenu {
  /** etapa `fim`: ninguém espera nela */
  semDono: boolean
  /** as escolhas que o menu oferece, na ordem da tela */
  escolhas: Escolha[]
  /** `Automático` não está entre as escolhas: a linha que explica por quê */
  porQueSemAuto: string | null
  /** «Voltar ao padrão» só faz sentido com uma linha na tabela */
  podeVoltar: boolean
  /** o aviso de que o automático não dispara agora (modo do projeto / daemon pausado), ou "" */
  avisoAuto: string
}

export function opcoesDoMenu(n: ApNo, tem: { linha: boolean; modo: string; daemonPausado: boolean }): OpcoesDoMenu {
  if (n.fim || !n.ator) {
    return { semDono: true, escolhas: [], porQueSemAuto: null, podeVoltar: tem.linha, avisoAuto: '' }
  }
  const auto = podeAutoDoNo(n)
  return {
    semDono: false,
    escolhas: auto ? [PESSOA_A, PESSOA_B, 'terceiro', 'auto'] : [PESSOA_A, PESSOA_B, 'terceiro'],
    porQueSemAuto: auto ? null : porQueSemAuto(n),
    podeVoltar: tem.linha,
    avisoAuto: auto ? situacaoAuto(tem.modo, tem.daemonPausado) : '',
  }
}

export const ROTULO_ESCOLHA: Record<Escolha, string> = { [PESSOA_A]: 'Alex', [PESSOA_B]: 'Sam', terceiro: 'Terceirizado', auto: 'Automático' }

/** O dono por extenso: «Alex», «Sam», «Terceirizado (<quem>)», «Automático (roda sozinho)», «Máquina», «ninguém espera». */
export function donoPorExtenso(ef: EfetivoNo, n: Pick<ApNo, 'fim' | 'ator'>): string {
  if (n.fim || !n.ator) return 'ninguém espera nesta etapa'
  if (ef.escolha === 'auto') return 'Automático (roda sozinho)'
  if (ef.dono === PESSOA_A || ef.dono === PESSOA_B) return NOME_PESSOA[ef.dono]
  if (ef.dono === 'terceiro') return ef.quem ? `Terceirizado (${ef.quem})` : 'Terceirizado'
  return 'Máquina'
}

/** «02/12 14:03», no relógio de Brasília (a data em que a troca foi gravada). */
export function dataDaTroca(iso: string | null): string {
  const t = iso ? Date.parse(iso) : NaN
  if (Number.isNaN(t)) return ''
  const o: Record<string, string> = {}
  for (const p of new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(t))) {
    o[p.type] = p.value
  }
  return `${o.day}/${o.month} ${o.hour}:${o.minute}`
}

/** «trocado por Sam em 02/12 14:03» (sem nome: «trocado em 02/12 14:03»); "" se a etapa não está trocada. */
export function fraseTrocado(ef: EfetivoNo, nomes: Readonly<Record<string, string>>): string {
  if (!ef.trocado) return ''
  const quem = ef.atualizado_por ? nomes[ef.atualizado_por] : undefined
  const quando = dataDaTroca(ef.atualizado_em)
  return ['trocado', quem ? `por ${quem}` : '', quando ? `em ${quando}` : ''].filter(Boolean).join(' ')
}

/**
 * Os canais que dividem o modelo `_fila` e têm ESTA etapa (o mapa global traz o `tipo` e os nós de cada projeto). A lista
 * vem do registro: nunca é escrita à mão. A etapa da comunidade (outro projeto) não entra: a troca dela vale só para ela.
 */
export function canaisDaEtapa(
  projetos: readonly { projeto: string; tipo: string; nos?: readonly Pick<ApNo, 'id' | 'projeto'>[] }[],
  etapa: string,
): string[] {
  return projetos
    .filter((p) => p.tipo === 'fila' && (p.nos ?? []).some((n) => n.id === etapa && n.projeto === p.projeto))
    .map((p) => p.projeto)
}

/** Onde a troca vale: «este canal» (só o projeto do mapa) ou «os canais» (uma linha por projeto, a mesma etapa). */
export function projetosDaTroca(escopo: 'este' | 'todos', este: string, canais: readonly string[]): string[] {
  if (escopo === 'este' || !canais.includes(este)) return [este]
  return [...canais]
}

const PRAZO_MAX = 365

/** Confere o que o menu vai gravar (as mesmas regras do banco), na frase que o dono lê. `null` = pode gravar. */
export function validarPedido(p: PedidoDono): string | null {
  if (!p.projetos.length) return 'Escolha onde a troca vale.'
  if (p.dono === 'terceiro') {
    const quem = (p.quem ?? '').trim()
    if (!quem) return 'Diga com quem está (o nome da pessoa ou da empresa).'
    if (quem.length > 200) return 'O nome de «com quem» passa de 200 letras.'
    if (p.prazo_dias !== null && (!Number.isInteger(p.prazo_dias) || p.prazo_dias < 1 || p.prazo_dias > PRAZO_MAX)) {
      return `O prazo é de 1 a ${PRAZO_MAX} dias (deixe vazio para não cobrar).`
    }
  }
  return null
}

/** O texto do campo «prazo em dias» → número, vazio → null (sem cobrança), lixo → NaN (a validação recusa). */
export function lerPrazo(texto: string): number | null {
  const t = texto.trim()
  if (!t) return null
  return /^\d+$/.test(t) ? Number(t) : Number.NaN
}

/** A linha que vai ao banco (SÓ estas colunas: quem e quando são do banco). */
export function linhaParaGravar(p: PedidoDono, projeto: string) {
  const terceiro = p.dono === 'terceiro'
  return {
    projeto,
    etapa: p.etapa,
    dono: p.dono,
    quem: terceiro ? (p.quem ?? '').trim() : null,
    prazo_dias: terceiro ? p.prazo_dias : null,
    responsavel: p.responsavel,
  }
}

// ── o que a tela recebe da fonte (nuvem ou hub local) ──────────────────────────────────────────────────

/**
 * O gancho `ganchos.useDonos()` devolve isto. No modo nuvem a fonte é o Supabase (lido e gravado direto, sem passar pelo PC:
 * funciona com ele desligado); no hub local é a API do PC, que grava na nuvem. A tela não sabe a diferença.
 */
export interface DonosUso {
  /** a tabela `donos`; null = ainda não leu ou não deu para ler (o mapa fica como o PC o subiu) */
  linhas: LinhaDono[] | null
  erroLeitura: string | null
  /** uuid de `pessoas` → nome («trocado por Sam») */
  nomes: Record<string, string>
  /** quem está trocando (o `responsavel` que o menu propõe) */
  eu: PessoaChave
  /** o daemon do PC está pausado (o «automático» não dispara) */
  daemonPausado: boolean
  gravar: (pedido: PedidoDono) => Promise<ResultadoDono>
  voltarAoPadrao: (projetos: string[], etapa: string) => Promise<ResultadoDono>
  recarregar: () => Promise<void>
  /** o mapa avisa quantas etapas dele mostram um dono que o snapshot do PC ainda não tem (a faixa do topo usa) */
  avisarDivergentes: (chave: string, n: number) => void
}

/** O que o ganchos devolve fora do modo nuvem quando não há fonte (testes isolados): nada lido, nada gravado. */
export const SEM_DONOS: DonosUso = {
  linhas: null,
  erroLeitura: null,
  nomes: {},
  eu: PESSOA_A,
  daemonPausado: false,
  gravar: async () => ({ ok: false, motivo: 'Sem fonte de donos neste modo.' }),
  voltarAoPadrao: async () => ({ ok: false, motivo: 'Sem fonte de donos neste modo.' }),
  recarregar: async () => undefined,
  avisarDivergentes: () => undefined,
}

/** A frase de uma gravação que deu certo (o que o dono precisa saber sobre QUANDO a pendência muda). */
export const FRASE_GRAVADO = 'Gravado. A pendência muda na lista de cada um em até 2 minutos; com o PC desligado, quando ele voltar.'
