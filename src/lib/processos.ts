/**
 * Épico 09 · 09.5 — os processos da empresa fora da produção de vídeo: lista com cadência e «feito» à mão (§4.8 do épico).
 * Funções PURAS (testadas sem DOM, com o relógio de Brasília fixo). Os dados vêm de duas tabelas do Supabase
 * (`processos` e `processo_feitos`, migração 0002) lidas DIRETO pelo site: nada passa pelo PC (funciona com ele desligado).
 *
 * As regras de período (relógio de Brasília, UTC−3, sem horário de verão):
 *   · diária  → período = o dia (`AAAA-MM-DD`); vence no próprio dia;
 *   · semanal → período = a semana ISO (`AAAA-Www`, segunda = 1); vence no dia `dia` (1–7) dessa semana;
 *   · mensal  → período = o mês (`AAAA-MM`); vence no dia `dia` (1–31; mês mais curto = o último dia);
 *   · avulsa  → período = a própria data `prazo` (`AAAA-MM-DD`): feita uma vez, some; sem «feito» continua vencida.
 * Atrasado = hoje passou do vencimento do período corrente sem «feito».
 *
 * Quem recebe a pendência (tabela do §4.2): Alex/Sam → a pessoa; «os dois» → cada um (um «feito» de qualquer um tira dos
 * dois: é o mesmo período); terceiro → «Com terceiros» (fora da conta dos dois) e,
 * passado o prazo, «Cobrar <quem>: <processo>» para o `responsavel`; automático → só aparece (como «Parou») para o
 * `responsavel` quando alguém marca «parou».
 */
import type { ApComTerceiro, ApInbox } from './autopilot.ts'
import { ESCOLHAS, ROTULO_ESCOLHA, type Escolha } from './donos.ts'
import { PESSOAS_CHAVES, inboxDaPessoa, contarInbox, type PessoaChave, PESSOA_A, PESSOA_B } from './pessoa.ts'

/** O dono de um processo: os 4 da etapa + «os dois» (a revisão de segunda é de ambos). */
export type DonoProcesso = Escolha | 'ambos'
export const DONOS_PROCESSO: DonoProcesso[] = [...ESCOLHAS, 'ambos']
export const ROTULO_DONO_PROCESSO: Record<DonoProcesso, string> = { ...ROTULO_ESCOLHA, ambos: 'Os dois (Alex e Sam)' }
/** Dono que é gente: a pendência é de quem faz (não há «quem cobra»). */
export const donoEhGente = (d: DonoProcesso): boolean => d === PESSOA_A || d === PESSOA_B || d === 'ambos'

export type Cadencia = 'diaria' | 'semanal' | 'mensal' | 'avulsa'
export const CADENCIAS: Cadencia[] = ['diaria', 'semanal', 'mensal', 'avulsa']
export const ROTULO_CADENCIA: Record<Cadencia, string> = { diaria: 'Todo dia', semanal: 'Toda semana', mensal: 'Todo mês', avulsa: 'Uma vez' }

/** Uma linha da tabela `processos` como o site a lê. */
export interface LinhaProcesso {
  id: string
  area: string
  nome: string
  instrucao: string
  link: string | null
  dono: DonoProcesso
  quem: string | null
  responsavel: PessoaChave
  cadencia: Cadencia
  dia: number | null
  prazo: string | null
  ativo: boolean
  parou_em: string | null
  atualizado_por: string | null
  atualizado_em: string | null
}

/** Uma linha de `processo_feitos`. */
export interface LinhaFeito {
  processo_id: string
  periodo: string
  feito_por: string | null
  feito_em: string | null
  nota: string | null
}

/** O que a tela manda gravar num processo (quem e quando o banco carimba; o `id` nasce no banco). */
export interface CamposProcesso {
  area: string
  nome: string
  instrucao: string
  link: string | null
  dono: DonoProcesso
  quem: string | null
  responsavel: PessoaChave
  cadencia: Cadencia
  dia: number | null
  prazo: string | null
  ativo: boolean
}

export type ResultadoProcesso = { ok: true } | { ok: false; motivo: string }

// ── datas (texto `AAAA-MM-DD`, aritmética em UTC: nunca depende do fuso do aparelho) ─────────────────────────────

const UTC_BRASILIA_MS = 3 * 3_600_000

/** O dia de hoje em Brasília (`AAAA-MM-DD`), de um instante. */
export function hojeBrasilia(agora: number | Date = Date.now()): string {
  const t = typeof agora === 'number' ? agora : agora.getTime()
  return new Date(t - UTC_BRASILIA_MS).toISOString().slice(0, 10)
}

/** O dia, em Brasília, de um carimbo ISO do banco; "" se não for data. */
export function diaBrasilia(iso: string | null | undefined): string {
  const t = iso ? Date.parse(iso) : Number.NaN
  return Number.isNaN(t) ? '' : hojeBrasilia(t)
}

const partes = (d: string): [number, number, number] => {
  const [a, m, dia] = d.split('-').map(Number)
  return [a, m, dia]
}
const paraTexto = (t: Date): string => t.toISOString().slice(0, 10)
const noUtc = (d: string): Date => {
  const [a, m, dia] = partes(d)
  return new Date(Date.UTC(a, m - 1, dia))
}

export function somar(dia: string, n: number): string {
  const [a, m, d] = partes(dia)
  return paraTexto(new Date(Date.UTC(a, m - 1, d + n)))
}

/** 1 = segunda … 7 = domingo. */
export function diaDaSemana(dia: string): number {
  return ((noUtc(dia).getUTCDay() + 6) % 7) + 1
}

export function ultimoDiaDoMes(ano: number, mes: number): number {
  return new Date(Date.UTC(ano, mes, 0)).getUTCDate()
}

const dois = (n: number) => String(n).padStart(2, '0')

/** A semana ISO de um dia, `AAAA-Www` (a semana é da quinta-feira dela: 31/12 pode cair na semana 1 do ano seguinte). */
export function semanaIso(dia: string): string {
  const quinta = somar(dia, 4 - diaDaSemana(dia))
  const [ano] = partes(quinta)
  const inicio = Date.UTC(ano, 0, 1)
  const n = Math.floor((noUtc(quinta).getTime() - inicio) / 86_400_000)
  return `${ano}-W${dois(Math.floor(n / 7) + 1)}`
}

/** A segunda-feira de uma semana ISO `AAAA-Www`. */
export function segundaDaSemana(periodo: string): string {
  const m = /^(\d{4})-W(\d{2})$/.exec(periodo)
  if (!m) return ''
  const ano = Number(m[1])
  const quatroDeJaneiro = `${ano}-01-04` // a semana 1 é a que tem o dia 4 de janeiro
  const segunda1 = somar(quatroDeJaneiro, 1 - diaDaSemana(quatroDeJaneiro))
  return somar(segunda1, (Number(m[2]) - 1) * 7)
}

const mesSeguinte = (mes: string): string => {
  const [a, m] = partes(`${mes}-01`)
  return m === 12 ? `${a + 1}-01` : `${a}-${dois(m + 1)}`
}

export function dataValida(d: string | null | undefined): d is string {
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false
  return paraTexto(noUtc(d)) === d
}

// ── o período de um processo ───────────────────────────────────────────────────────────────────────────────────────

type ParaPeriodo = Pick<LinhaProcesso, 'cadencia' | 'dia' | 'prazo'>

/** O período em que `hoje` cai para este processo (avulsa: a própria data do prazo). */
export function periodoCorrente(p: ParaPeriodo, hoje: string): string {
  switch (p.cadencia) {
    case 'diaria':
      return hoje
    case 'semanal':
      return semanaIso(hoje)
    case 'mensal':
      return hoje.slice(0, 7)
    case 'avulsa':
      return p.prazo ?? hoje
  }
}

/** O dia (`AAAA-MM-DD`) em que vence o período. Mês mais curto que o `dia` = o último dia do mês. */
export function vencimentoDoPeriodo(p: ParaPeriodo, periodo: string): string {
  switch (p.cadencia) {
    case 'diaria':
    case 'avulsa':
      return periodo
    case 'semanal':
      return somar(segundaDaSemana(periodo), (p.dia ?? 1) - 1)
    case 'mensal': {
      const [a, m] = partes(`${periodo}-01`)
      return `${periodo}-${dois(Math.min(p.dia ?? 1, ultimoDiaDoMes(a, m)))}`
    }
  }
}

/** O período seguinte (o de depois de um «feito»). Avulsa não tem: feita uma vez, some. */
export function periodoSeguinte(p: ParaPeriodo, periodo: string): string | null {
  switch (p.cadencia) {
    case 'diaria':
      return somar(periodo, 1)
    case 'semanal':
      return semanaIso(somar(segundaDaSemana(periodo), 7))
    case 'mensal':
      return mesSeguinte(periodo)
    case 'avulsa':
      return null
  }
}

export interface SituacaoProcesso {
  periodo: string
  /** o dia em que vence o período corrente */
  vencimento: string
  feito: LinhaFeito | null
  /** passou do vencimento sem «feito» */
  atrasado: boolean
  /** avulsa já feita: não tem mais nada a fazer */
  concluido: boolean
  /** a «próxima data»: o vencimento do período corrente se falta fazer; senão o do próximo período (avulsa feita: null) */
  proxima: string | null
}

export const chaveFeito = (id: string, periodo: string): string => `${id}|${periodo}`

export function indexarFeitos(feitos: readonly LinhaFeito[]): Map<string, LinhaFeito> {
  return new Map(feitos.map((f) => [chaveFeito(f.processo_id, f.periodo), f]))
}

export function situacaoDoProcesso(p: LinhaProcesso, feitos: ReadonlyMap<string, LinhaFeito>, hoje: string): SituacaoProcesso {
  const periodo = periodoCorrente(p, hoje)
  const vencimento = vencimentoDoPeriodo(p, periodo)
  const feito = feitos.get(chaveFeito(p.id, periodo)) ?? null
  if (!feito) return { periodo, vencimento, feito: null, atrasado: hoje > vencimento, concluido: false, proxima: vencimento }
  const seguinte = periodoSeguinte(p, periodo)
  return { periodo, vencimento, feito, atrasado: false, concluido: seguinte === null, proxima: seguinte ? vencimentoDoPeriodo(p, seguinte) : null }
}

// ── as palavras ────────────────────────────────────────────────────────────────────────────────────────────────────

const DIAS_DA_SEMANA = ['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo']
export const NOME_DIA_DA_SEMANA = (n: number): string => DIAS_DA_SEMANA[n - 1] ?? ''

/** «05/12» (ou «05/12/2027» quando o ano não é o de hoje). */
export function fmtDia(dia: string | null, hoje: string): string {
  if (!dataValida(dia)) return ''
  const [a, m, d] = partes(dia)
  return a === partes(hoje)[0] ? `${dois(d)}/${dois(m)}` : `${dois(d)}/${dois(m)}/${a}`
}

/** A cadência em palavras: «todo dia», «toda segunda», «todo dia 5», «uma vez, até 10/12». */
export function fraseDaCadencia(p: ParaPeriodo, hoje: string): string {
  switch (p.cadencia) {
    case 'diaria':
      return 'todo dia'
    case 'semanal': {
      const n = p.dia ?? 1
      return `${n >= 6 ? 'todo' : 'toda'} ${NOME_DIA_DA_SEMANA(n)}`
    }
    case 'mensal':
      return `todo dia ${p.dia ?? ''}`.trim()
    case 'avulsa':
      return `uma vez, até ${fmtDia(p.prazo, hoje)}`
  }
}

/** O dono por extenso: «Alex», «Sam», «Terceirizado (a contabilidade)», «Automático (roda sozinho)». */
export function donoDoProcesso(p: Pick<LinhaProcesso, 'dono' | 'quem'>): string {
  if (p.dono === 'auto') return 'Automático (roda sozinho)'
  if (p.dono === 'terceiro') return p.quem ? `Terceirizado (${p.quem})` : 'Terceirizado'
  return ROTULO_DONO_PROCESSO[p.dono]
}

/** A frase do vencimento: «vence hoje», «vence 10/12», «atrasado: era para 05/12». */
export function fraseDoPrazo(vencimento: string, atrasado: boolean, hoje: string): string {
  if (atrasado) return `atrasado: era para ${fmtDia(vencimento, hoje)}`
  if (vencimento === hoje) return 'vence hoje'
  if (vencimento === somar(hoje, 1)) return 'vence amanhã'
  return `vence ${fmtDia(vencimento, hoje)}`
}

// ── a pendência ────────────────────────────────────────────────────────────────────────────────────────────────────

export type TipoPendencia = 'fazer' | 'cobrar' | 'parou'

export interface PendenciaProcesso {
  processo: LinhaProcesso
  tipo: TipoPendencia
  /** de quem é a pendência (a dona do processo, ou o `responsavel` do terceiro/automático) */
  pessoa: PessoaChave
  /** o período em que o «feito» vai ser gravado (o que a pessoa viu) */
  periodo: string
  /** quando vence (parou: o dia em que parou); null = sem data */
  vencimento: string | null
  atrasado: boolean
  /** «Fazer…», «Cobrar Ana: <processo>», «Parou: <processo>» */
  titulo: string
  /** «vence 10/12», «atrasado: era para 05/12», «parou em 01/12» */
  frase: string
}

export interface ProcessosCalculados {
  hoje: string
  /** o que espera alguém DOS DOIS (vencido primeiro, depois por data); processo «os dois» aparece uma vez por pessoa */
  pendencias: PendenciaProcesso[]
  /** quantos processos esperam alguém, contando UMA vez o que é «dos dois» (a soma da Empresa) */
  pendenciasUnicas: number
  porPessoa: Record<PessoaChave, PendenciaProcesso[]>
  /** o que está com terceiros e ainda não foi feito (vencidos primeiro): fora da conta dos dois */
  comTerceiros: ApComTerceiro[]
  /** quantos terceiros ainda NÃO passaram do prazo (os vencidos já são «Cobrar» de alguém) */
  terceirosNoPrazo: number
  /** a situação de cada processo (ativo ou pausado) pelo id */
  situacoes: Map<string, SituacaoProcesso>
}

const ordenar = (a: PendenciaProcesso, b: PendenciaProcesso): number =>
  Number(b.atrasado) - Number(a.atrasado) ||
  (a.vencimento ?? '9999-99-99').localeCompare(b.vencimento ?? '9999-99-99') ||
  a.processo.area.localeCompare(b.processo.area, 'pt-BR') ||
  a.processo.nome.localeCompare(b.processo.nome, 'pt-BR')

/**
 * A conta inteira, de uma vez: dado a lista, os «feitos» e o instante, o que espera cada pessoa e o que está com terceiros.
 * Processo pausado (`ativo = false`) nunca entra. Leitura incompleta é problema de quem chama (passe `null` e não chame).
 */
export function calcularProcessos(processos: readonly LinhaProcesso[], feitos: readonly LinhaFeito[], agora: number | Date = Date.now()): ProcessosCalculados {
  const hoje = hojeBrasilia(agora)
  const idx = indexarFeitos(feitos)
  const situacoes = new Map<string, SituacaoProcesso>()
  const pendencias: PendenciaProcesso[] = []
  const terceiros: { t: ApComTerceiro; atrasado: boolean; vencimento: string }[] = []
  for (const p of processos) {
    const s = situacaoDoProcesso(p, idx, hoje)
    situacoes.set(p.id, s)
    if (!p.ativo) continue
    if (donoEhGente(p.dono)) {
      if (s.feito) continue
      const quem: PessoaChave[] = p.dono === 'ambos' ? [...PESSOAS_CHAVES] : [p.dono as PessoaChave]
      for (const pessoa of quem) {
        pendencias.push({
          processo: p,
          tipo: 'fazer',
          pessoa,
          periodo: s.periodo,
          vencimento: s.vencimento,
          atrasado: s.atrasado,
          titulo: p.nome,
          frase: fraseDoPrazo(s.vencimento, s.atrasado, hoje),
        })
      }
    } else if (p.dono === 'terceiro') {
      if (s.feito) continue
      const quem = p.quem ?? 'terceiro'
      terceiros.push({
        atrasado: s.atrasado,
        vencimento: s.vencimento,
        t: {
          projeto: p.area,
          item: `processo-${p.id}`,
          etapa: 'processo',
          rotulo: fraseDaCadencia(p, hoje),
          titulo: p.nome,
          quem,
          desde: null,
          dias: null,
          prazo_dias: null,
          vencido: s.atrasado,
          responsavel: p.responsavel,
          processo: {
            nome: p.nome,
            area: p.area,
            frase: `com ${quem} · ${fraseDaCadencia(p, hoje)} · ${fraseDoPrazo(s.vencimento, s.atrasado, hoje)}`,
          },
        },
      })
      if (s.atrasado) {
        pendencias.push({
          processo: p,
          tipo: 'cobrar',
          pessoa: p.responsavel,
          periodo: s.periodo,
          vencimento: s.vencimento,
          atrasado: true,
          titulo: `Cobrar ${quem}: ${p.nome}`,
          frase: fraseDoPrazo(s.vencimento, true, hoje),
        })
      }
    } else if (p.parou_em) {
      const parou = diaBrasilia(p.parou_em)
      pendencias.push({
        processo: p,
        tipo: 'parou',
        pessoa: p.responsavel,
        periodo: s.periodo,
        vencimento: parou || null,
        atrasado: true, // parado é urgente: vai junto com os vencidos, no começo
        titulo: `Parou: ${p.nome}`,
        frase: parou ? `parou em ${fmtDia(parou, hoje)}` : 'parou',
      })
    }
  }
  pendencias.sort(ordenar)
  terceiros.sort((a, b) => Number(b.atrasado) - Number(a.atrasado) || a.vencimento.localeCompare(b.vencimento) || a.t.titulo.localeCompare(b.t.titulo, 'pt-BR'))
  const porPessoa = { [PESSOA_A]: [], [PESSOA_B]: [] } as Record<PessoaChave, PendenciaProcesso[]>
  for (const x of pendencias) porPessoa[x.pessoa].push(x)
  return {
    hoje,
    pendencias,
    pendenciasUnicas: new Set(pendencias.map((x) => `${x.processo.id}|${x.tipo}`)).size,
    porPessoa,
    comTerceiros: terceiros.map((x) => x.t),
    terceirosNoPrazo: terceiros.filter((x) => !x.atrasado).length,
    situacoes,
  }
}

/** «Com terceiros» do Início: os do PC (já ordenados) e os dos processos, os vencidos primeiro (a ordem de cada grupo se mantém). */
export function juntarComTerceiros(doPc: readonly ApComTerceiro[] | undefined, deProcessos: readonly ApComTerceiro[]): ApComTerceiro[] {
  const todos = [...(doPc ?? []), ...deProcessos]
  return [...todos.filter((t) => t.vencido), ...todos.filter((t) => !t.vencido)]
}

// ── a contagem: UMA função para o Início, o seletor e o quadro de tarefas do Placar ─────────────────────────────────

export interface Esperando {
  /** o que a produção (o snapshot do PC, com os donos já trocados) manda para esta pessoa */
  producao: number
  /** os processos dela (a fazer, «Cobrar», «Parou») */
  processos: number
  total: number
}

/** Quantos itens esperam UMA pessoa: a produção + os processos dela. Nenhuma regra de dono aqui: usa `inboxDaPessoa`. */
export function esperandoDaPessoa(inbox: ApInbox, pessoa: PessoaChave, calc: ProcessosCalculados | null | undefined): Esperando {
  const producao = inboxDaPessoa(inbox, pessoa).total
  const processos = calc?.porPessoa[pessoa].length ?? 0
  return { producao, processos, total: producao + processos }
}

export interface EsperandoEmpresa extends Esperando {
  [pessoa: string]: number
  /** com terceiros: os da produção + os processos terceirizados ainda dentro do prazo */
  terceiro: number
}

/** A «Empresa»: a soma das duas pessoas + os terceiros, produção + processos. */
export function esperandoDaEmpresa(inbox: ApInbox, calc: ProcessosCalculados | null | undefined): EsperandoEmpresa {
  const c = contarInbox(inbox)
  const nk = calc?.porPessoa[PESSOA_A].length ?? 0
  const nj = calc?.porPessoa[PESSOA_B].length ?? 0
  const nt = calc?.terceirosNoPrazo ?? 0
  // «os dois» conta na fila de cada um, mas uma vez só no total da empresa
  const processos = (calc?.pendenciasUnicas ?? nk + nj) + nt
  return { producao: c.total, processos, total: c.total + processos, [PESSOA_A]: c[PESSOA_A] + nk, [PESSOA_B]: c[PESSOA_B] + nj, terceiro: c.terceiro + nt }
}

// ── o que a tela recebe da fonte (nuvem ou hub local) ──────────────────────────────────────────────────────────────

/** O gancho `ganchos.useProcessos()` devolve isto. Hub local: `disponivel = false` (o PC não escreve nestas tabelas). */
export interface ProcessosUso {
  /** só o modo nuvem lê e grava os processos */
  disponivel: boolean
  /** null = ainda não leu (ou não deu para ler): as contas ficam só com a produção, nunca com zero inventado */
  processos: LinhaProcesso[] | null
  feitos: LinhaFeito[] | null
  erroLeitura: string | null
  /** uuid de `pessoas` → nome («feito por Sam») */
  nomes: Record<string, string>
  /** quem está olhando (o `responsavel` que o formulário propõe); null = conta sem par */
  eu: PessoaChave | null
  criar: (c: CamposProcesso) => Promise<ResultadoProcesso>
  mudar: (id: string, c: Partial<CamposProcesso>) => Promise<ResultadoProcesso>
  apagar: (id: string) => Promise<ResultadoProcesso>
  marcarFeito: (id: string, periodo: string, nota: string) => Promise<ResultadoProcesso>
  desmarcarFeito: (id: string, periodo: string) => Promise<ResultadoProcesso>
  /** processo automático: «parou» (true) ou «voltou a rodar» (false) */
  marcarParou: (id: string, parou: boolean) => Promise<ResultadoProcesso>
  recarregar: () => Promise<void>
}

const SEM_FONTE = async (): Promise<ResultadoProcesso> => ({ ok: false, motivo: 'Os processos só existem no site (modo nuvem).' })

/** O que o ganchos devolve no hub local: nada lido, nada gravado. */
export const SEM_PROCESSOS: ProcessosUso = {
  disponivel: false,
  processos: null,
  feitos: null,
  erroLeitura: null,
  nomes: {},
  eu: null,
  criar: SEM_FONTE,
  mudar: SEM_FONTE,
  apagar: SEM_FONTE,
  marcarFeito: SEM_FONTE,
  desmarcarFeito: SEM_FONTE,
  marcarParou: SEM_FONTE,
  recarregar: async () => undefined,
}

// ── o formulário: as MESMAS regras do banco, na frase que o dono lê ─────────────────────────────────────────────────

/** O que o formulário digita (tudo texto, como vem dos campos). */
export interface FormProcesso {
  area: string
  nome: string
  instrucao: string
  link: string
  dono: DonoProcesso
  quem: string
  responsavel: PessoaChave
  cadencia: Cadencia
  /** semanal: «1» a «7»; mensal: «1» a «31» */
  dia: string
  /** `AAAA-MM-DD` (avulsa) */
  prazo: string
}

export function formVazio(eu: PessoaChave | null): FormProcesso {
  const dono: DonoProcesso = eu ?? PESSOA_A
  return { area: '', nome: '', instrucao: '', link: '', dono, quem: '', responsavel: eu ?? PESSOA_A, cadencia: 'semanal', dia: '1', prazo: '' }
}

export function formDoProcesso(p: LinhaProcesso): FormProcesso {
  return {
    area: p.area,
    nome: p.nome,
    instrucao: p.instrucao,
    link: p.link ?? '',
    dono: p.dono,
    quem: p.quem ?? '',
    responsavel: p.responsavel,
    cadencia: p.cadencia,
    dia: p.dia === null ? '' : String(p.dia),
    prazo: p.prazo ?? '',
  }
}

/** O formulário → as colunas que vão ao banco (pessoa-dona: o responsável é ela mesma; «dia»/«prazo» só da cadência certa). */
export function camposDoForm(f: FormProcesso, ativo = true): CamposProcesso {
  const terceiro = f.dono === 'terceiro'
  const dia = f.cadencia === 'semanal' || f.cadencia === 'mensal' ? (/^\d+$/.test(f.dia.trim()) ? Number(f.dia.trim()) : Number.NaN) : null
  return {
    area: f.area.trim(),
    nome: f.nome.trim(),
    instrucao: f.instrucao.trim(),
    link: f.link.trim() || null,
    dono: f.dono,
    quem: terceiro ? f.quem.trim() : null,
    responsavel: f.dono === PESSOA_A || f.dono === PESSOA_B ? f.dono : f.responsavel, // «os dois»: fica o que já estava (a coluna é obrigatória)
    cadencia: f.cadencia,
    dia,
    prazo: f.cadencia === 'avulsa' ? f.prazo.trim() : null,
    ativo,
  }
}

/** Confere o que vai ao banco (as regras do CHECK da tabela) e devolve a PRIMEIRA frase de erro; `null` = pode gravar. */
export function validarProcesso(c: CamposProcesso, existentes: readonly LinhaProcesso[] = [], idAtual: string | null = null): string | null {
  if (!c.area || c.area.length > 80) return 'Diga a área (até 80 letras): Financeiro, Gestão, Máquina…'
  if (!c.nome || c.nome.length > 200) return 'Diga o nome do processo (até 200 letras).'
  if (c.instrucao.length > 4000) return 'A instrução passa de 4000 letras.'
  if (c.link !== null && (c.link.length > 2000 || !/^https?:\/\//i.test(c.link))) return 'O link tem de começar com http:// ou https://.'
  if (!(DONOS_PROCESSO as string[]).includes(c.dono)) return 'Escolha o dono.'
  if (c.dono === 'terceiro') {
    if (!c.quem) return 'Terceirizado precisa dizer com quem está (o nome da pessoa ou da empresa).'
    if (c.quem.length > 200) return 'O nome de «com quem» passa de 200 letras.'
  }
  if (!PESSOAS_CHAVES.includes(c.responsavel)) return 'Escolha quem cobra (Alex ou Sam).'
  if (!CADENCIAS.includes(c.cadencia)) return 'Escolha a cadência.'
  if (c.cadencia === 'semanal' && !(c.dia !== null && Number.isInteger(c.dia) && c.dia >= 1 && c.dia <= 7)) return 'Escolha o dia da semana.'
  if (c.cadencia === 'mensal' && !(c.dia !== null && Number.isInteger(c.dia) && c.dia >= 1 && c.dia <= 31)) return 'O dia do mês vai de 1 a 31.'
  if (c.cadencia === 'avulsa' && !dataValida(c.prazo)) return 'Uma vez só pede a data limite (dia/mês/ano).'
  const repetido = existentes.find((p) => p.id !== idAtual && p.area === c.area && p.nome === c.nome)
  if (repetido) return 'Já existe um processo com este nome nesta área.'
  return null
}

/** As áreas, sem repetir, em ordem de alfabeto (as sugestões do campo «Área»). */
export function areasDe(processos: readonly LinhaProcesso[]): string[] {
  return [...new Set(processos.map((p) => p.area))].sort((a, b) => a.localeCompare(b, 'pt-BR'))
}

export interface GrupoDeArea {
  area: string
  processos: LinhaProcesso[]
}

/** Por área; dentro de cada uma, os ativos primeiro (por nome), depois os pausados. */
export function agruparPorArea(processos: readonly LinhaProcesso[]): GrupoDeArea[] {
  return areasDe(processos).map((area) => ({
    area,
    processos: processos
      .filter((p) => p.area === area)
      .sort((a, b) => Number(b.ativo) - Number(a.ativo) || a.nome.localeCompare(b.nome, 'pt-BR')),
  }))
}
