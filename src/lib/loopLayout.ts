/**
 * Épico 04 · 04.2 — geometria do mapa do loop: da GRADE que a API devolve (coluna x, linha y) para px do SVG.
 * Funções puras (testadas sem DOM). A API decide QUEM fica onde; aqui só se decide o tamanho de cada coisa.
 */
import type { ApAresta, ApFicha, ApGrafo, ApNo } from './autopilot.ts'

export const CARD_W = 96
export const CARD_H = 58
export const COL = 106
export const CHIP_H = 18
export const CHIP_GAP = 3
/** até 3 fichas visíveis por nó; acima disso, 2 + a ficha de grupo "×N" (04 §4.4: nunca empilha fora do quadro) */
export const MAX_CHIPS = 3
const FICHAS_H = 4 + MAX_CHIPS * (CHIP_H + CHIP_GAP)
export const ROW = CARD_H + FICHAS_H + 26
export const PAD_L = 24
export const PAD_T = 30
export const PAD_R = 12
export const PAD_B = 12
/** fonte mínima do mapa em unidades do SVG (o SVG é desenhado em escala 1: 1 unidade = 1 px) */
export const FONTE_MIN = 12

/**
 * 04.3 — a geometria que muda com a largura: só a largura do cartão e o espaço entre colunas (a altura, as fontes
 * e as fichas não mudam). `GEO_PADRAO` é a do 04.2 (1404 px no alpha); `escolherLayout` encolhe o cartão até
 * `CARD_W_MIN` para o mapa caber sem rolar e, se nem assim cabe, manda desenhar em coluna (celular).
 */
export interface Geo {
  cardW: number
  col: number
  padL: number
}
export const GEO_PADRAO: Geo = { cardW: CARD_W, col: COL, padL: PAD_L }
/** abaixo disso a ficha não cabe «K.007-S1» (8 caracteres) e o rótulo cabe menos de 10 por linha */
export const CARD_W_MIN = 83
const GAP_COMPACTO = 8
const PAD_L_COMPACTO = 12

export type Layout = { modo: 'linha'; geo: Geo } | { modo: 'coluna' }

/** Largura que o mapa em linha ocupa com cartões de `cardW` (mesma conta de `tamanho`). */
function larguraCom(cols: number, g: Geo): number {
  return g.padL + (cols - 1) * g.col + g.cardW + PAD_R
}

/**
 * Linha ou coluna para a `largura` disponível (px do quadro, sem a borda): cabe com o cartão padrão → padrão;
 * cabe encolhendo o cartão (≥ 80 px) → o maior que cabe; não cabe → coluna. Nunca rola de lado.
 */
export function escolherLayout(largura: number, grade: ApGrafo['grade']): Layout {
  const cols = grade.x_max - grade.x_min + 1
  if (larguraCom(cols, GEO_PADRAO) <= largura) return { modo: 'linha', geo: GEO_PADRAO }
  const cardW = Math.min(CARD_W, Math.floor((largura - PAD_L_COMPACTO - PAD_R - (cols - 1) * GAP_COMPACTO) / cols))
  if (cardW < CARD_W_MIN) return { modo: 'coluna' }
  return { modo: 'linha', geo: { cardW, col: cardW + GAP_COMPACTO, padL: PAD_L_COMPACTO } }
}

/** Quantos caracteres cabem em cada texto do cartão de largura `cardW` (medido no 04.2: 96 px → 13 · 12 · 9). */
export function cabe(cardW: number): { rotulo: number; ator: number; ficha: number } {
  return {
    rotulo: Math.floor((cardW - 16) / 6.15),
    ator: Math.floor((cardW - 21) / 6.25),
    // monoespaçada a 12 px = 7,2 px por caractere; tira o ícone e o espaço
    ficha: Math.floor((cardW - 11) / 7.2) - 2,
  }
}

export interface Caixa {
  x: number
  y: number
  w: number
  h: number
  cx: number
  cy: number
}

export function caixa(no: Pick<ApNo, 'x' | 'y'>, grade: ApGrafo['grade'], g: Geo = GEO_PADRAO): Caixa {
  const x = g.padL + (no.x - grade.x_min) * g.col
  const y = PAD_T + (no.y - grade.y_min) * ROW
  return { x, y, w: g.cardW, h: CARD_H, cx: x + g.cardW / 2, cy: y + CARD_H / 2 }
}

export function tamanho(grade: ApGrafo['grade'], g: Geo = GEO_PADRAO): { w: number; h: number } {
  const cols = grade.x_max - grade.x_min + 1
  const linhas = grade.y_max - grade.y_min + 1
  return {
    w: larguraCom(cols, g),
    h: PAD_T + (linhas - 1) * ROW + CARD_H + FICHAS_H + PAD_B,
  }
}

/** Quebra o rótulo em até `linhas` linhas de `max` caracteres; o que sobra vira "…" (o texto inteiro vai no title). */
export function quebrar(texto: string, max = 14, linhas = 2): string[] {
  const out: string[] = []
  let atual = ''
  for (const p of texto.split(/\s+/).filter(Boolean)) {
    const cand = atual ? `${atual} ${p}` : p
    if (cand.length <= max) atual = cand
    else {
      if (atual) out.push(atual)
      atual = p
    }
  }
  if (atual) out.push(atual)
  const cabem = out.map((l) => cortar(l, max))
  if (cabem.length <= linhas) return cabem
  const res = cabem.slice(0, linhas)
  const ult = res[linhas - 1]
  res[linhas - 1] = ult.endsWith('…') ? ult : ult.length >= max ? `${ult.slice(0, max - 1)}…` : `${ult}…`
  return res
}

/** Corta um texto a `max` caracteres com "…". */
export function cortar(texto: string, max: number): string {
  return texto.length <= max ? texto : `${texto.slice(0, Math.max(1, max - 1))}…`
}

/** Prioridade na pilha do nó: parada, rodando, sua, o resto (a API já manda da mais antiga para a mais nova). */
function peso(f: ApFicha): number {
  if (f.parada) return 0
  if (f.rodando) return 1
  if (f.dele) return 2
  return 3
}

export interface PilhaDoNo {
  visiveis: ApFicha[]
  /** total de fichas no nó quando há grupo "×N" (0 = sem grupo) */
  grupo: number
  todas: ApFicha[]
}

export function pilhas(fichas: ApFicha[], max = MAX_CHIPS): Map<string, PilhaDoNo> {
  const por = new Map<string, ApFicha[]>()
  for (const f of fichas) {
    const l = por.get(f.no)
    if (l) l.push(f)
    else por.set(f.no, [f])
  }
  const out = new Map<string, PilhaDoNo>()
  for (const [no, l] of por) {
    const todas = l.map((f, i) => ({ f, i })).sort((a, b) => peso(a.f) - peso(b.f) || a.i - b.i).map((x) => x.f)
    const ok = todas.length <= max
    out.set(no, { todas, visiveis: ok ? todas : todas.slice(0, max - 1), grupo: ok ? 0 : todas.length })
  }
  return out
}

/** Onde a ficha `i` da pilha de um nó fica (abaixo do cartão, dentro da largura dele). */
export function posFicha(c: Caixa, i: number): { x: number; y: number } {
  return { x: c.x, y: c.y + CARD_H + 4 + i * (CHIP_H + CHIP_GAP) }
}

/**
 * O traçado de uma aresta.
 *  - mesma linha, vizinho à frente: reta do lado direito ao esquerdo;
 *  - mesma linha, pulando nós ou voltando: sobe para a "faixa" logo acima da linha (retorno mais alto que o
 *    principal, para não se confundirem), anda e desce no destino — nunca atravessa um cartão;
 *  - linhas diferentes: curva vertical (descendo pela esquerda do centro, subindo pela direita: ida e volta
 *    entre o mesmo par não se sobrepõem).
 */
export function caminho(a: Pick<ApAresta, 'tipo'>, s: Caixa, t: Caixa): string {
  const r = (n: number) => Math.round(n * 10) / 10
  if (s.y === t.y) {
    const vizinho = Math.abs(t.x - s.x) <= s.w + 12
    if (vizinho && t.x > s.x && a.tipo !== 'retorno') return `M${r(s.x + s.w)},${r(s.cy)} L${r(t.x)},${r(t.cy)}`
    const volta = t.x < s.x || a.tipo === 'retorno'
    const faixa = s.y - (volta ? 16 : 8)
    const sx = s.cx + (volta ? -12 : 12)
    const tx = t.cx + (volta ? 12 : -12)
    return `M${r(sx)},${r(s.y)} V${r(faixa)} H${r(tx)} V${r(t.y)}`
  }
  const desce = t.y > s.y
  const off = desce ? -10 : 10
  const sx = s.cx + off
  const tx = t.cx + off
  const sy = desce ? s.y + s.h : s.y
  const ty = desce ? t.y : t.y + t.h
  const my = (sy + ty) / 2
  return `M${r(sx)},${r(sy)} C${r(sx)},${r(my)} ${r(tx)},${r(my)} ${r(tx)},${r(ty)}`
}

/** Rótulo de ramo à esquerda da 1ª etapa da linha (só quando há colunas livres antes dela). */
export function rotulosDeRamo(g: ApGrafo, geo: Geo = GEO_PADRAO): { id: string; texto: string; x: number; y: number }[] {
  const out = []
  for (const r of g.ramos) {
    const daLinha = g.nos.filter((n) => n.y === r.y)
    if (!daLinha.length) continue
    const primeiro = daLinha.reduce((a, b) => (b.x < a.x ? b : a))
    if (primeiro.x <= g.grade.x_min) continue
    const c = caixa(primeiro, g.grade, geo)
    out.push({ id: r.id, texto: r.rotulo, x: c.x - 10, y: c.cy })
  }
  return out
}

/** 04.3 — o mapa em coluna (celular): a ordem de cima para baixo e o que entra em cada bloco. */
export interface NoEmColuna {
  no: ApNo
  /** rótulos das etapas para onde este nó volta (seta de retorno, que em coluna vira texto) */
  voltas: string[]
}
export type BlocoColuna =
  | ({ tipo: 'no'; desvio: boolean } & NoEmColuna)
  | { tipo: 'ramo'; ramo: ApGrafo['ramos'][number]; nos: NoEmColuna[] }

/**
 * A espinha de cima para baixo; cada desvio logo abaixo da etapa de onde sai (a da mesma coluna, ou a última
 * antes dela); cada ramo logo abaixo da âncora (ou no fim, se a âncora não estiver na espinha). Todo nó do
 * grafo aparece exatamente uma vez.
 */
export function ordemEmColuna(g: ApGrafo): BlocoColuna[] {
  const rot = new Map(g.nos.map((n) => [n.id, n.rotulo]))
  const voltas = (id: string) =>
    g.arestas.filter((a) => a.de === id && a.tipo === 'retorno').map((a) => rot.get(a.para) ?? a.para)
  const porX = (a: ApNo, b: ApNo) => a.x - b.x
  const espinha = g.nos.filter((n) => n.y === 0).sort(porX)
  const desvios = g.nos.filter((n) => n.y < 0).sort((a, b) => a.y - b.y || a.x - b.x)
  const ramos = [...g.ramos].sort((a, b) => a.y - b.y)
  const usados = new Set<string>()
  const out: BlocoColuna[] = []
  const blocoRamo = (r: ApGrafo['ramos'][number]): BlocoColuna => ({
    tipo: 'ramo',
    ramo: r,
    nos: g.nos
      .filter((n) => n.y === r.y)
      .sort(porX)
      .map((no) => ({ no, voltas: voltas(no.id) })),
  })
  espinha.forEach((m, i) => {
    out.push({ tipo: 'no', no: m, desvio: false, voltas: voltas(m.id) })
    const prox = espinha[i + 1]
    for (const d of desvios) {
      const daqui = d.x >= m.x && (!prox || d.x < prox.x)
      if (daqui || (i === 0 && d.x < m.x)) out.push({ tipo: 'no', no: d, desvio: true, voltas: voltas(d.id) })
    }
    for (const r of ramos)
      if (r.ancora === m.id) {
        out.push(blocoRamo(r))
        usados.add(r.id)
      }
  })
  for (const r of ramos) if (!usados.has(r.id)) out.push(blocoRamo(r))
  return out
}
