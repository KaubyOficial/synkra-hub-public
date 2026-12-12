/**
 * Épico 04 · 04.4 — a visão global (`/mapa`): um mini-mapa por projeto, as contagens e a ordem dos cards.
 * Funções puras (testadas sem DOM).
 */
import type { ApFicha, ApMapaProjeto } from './autopilot.ts'
import { esperaNaVisao, type Olhar, PESSOA_A } from './pessoa.ts'

export interface Resumo {
  /** itens que esperam você (sem contar os parados) */
  meus: number
  rodando: number
  parados: number
  pausado: boolean
}

/** `olhar` (08.5, online): quantos esperam a pessoa/lista que a tela mostra; sem ele (ou o Alex): `contagens.humano` de sempre. */
export function resumo(p: ApMapaProjeto, olhar?: Olhar): Resumo {
  const outraVisao = !!olhar && olhar.nuvem && olhar.ver !== PESSOA_A
  return {
    meus: outraVisao ? p.fichas.filter((f) => !f.fim && !f.parada && esperaNaVisao(f, olhar)).length : p.contagens.humano,
    rodando: p.fichas.filter((f) => f.rodando).length,
    parados: p.contagens.parados,
    pausado: p.modo === 'pausado',
  }
}

/** Mais paradas → mais esperas → nome; os pausados sempre no fim (não têm o que esperar). */
export function ordenar(ps: ApMapaProjeto[], olhar?: Olhar): ApMapaProjeto[] {
  return [...ps].sort((a, b) => {
    const ra = resumo(a, olhar)
    const rb = resumo(b, olhar)
    return (
      Number(ra.pausado) - Number(rb.pausado) ||
      rb.parados - ra.parados ||
      rb.meus - ra.meus ||
      a.projeto.localeCompare(b.projeto, 'pt-BR')
    )
  })
}

// ── mini-mapa: só a espinha e uma faixa por ramo; cada item como um ponto debaixo da etapa ──
export const MINI_COL = 14
export const MINI_SEG = 12
export const MINI_BARRA = 6
export const MINI_PONTO = 5
/** até 3 pontos empilhados por etapa; acima disso o 3º vira «+» */
export const MINI_PONTOS = 3
const MINI_LINHA = MINI_BARRA + 4 + MINI_PONTOS * (MINI_PONTO + 1) + 4

export interface MiniSegmento {
  id: string
  rotulo: string
  ator: string | null
  x: number
  y: number
  fim: boolean
}
export interface MiniPonto {
  chave: string
  x: number
  y: number
  estado: 'parada' | 'rodando' | 'sua' | 'outro'
  /** o 3º ponto de uma pilha maior: mostra «+N» */
  mais: number
}

export function estadoDaFicha(f: Pick<ApFicha, 'parada' | 'rodando' | 'dele' | 'dono'>, olhar?: Olhar): MiniPonto['estado'] {
  if (f.parada) return 'parada'
  if (f.rodando) return 'rodando'
  if (olhar ? esperaNaVisao(f, olhar) : f.dele) return 'sua'
  return 'outro'
}

/** A espera mais antiga que a tela mostra no card do projeto (online: a da pessoa/lista escolhida). */
export function maisAntigoNaVisao(p: ApMapaProjeto, olhar?: Olhar): string | null {
  if (!olhar || !olhar.nuvem || olhar.ver === PESSOA_A) return p.mais_antigo_dele
  const ds = p.fichas.filter((f) => !f.fim && f.desde && esperaNaVisao(f, olhar)).map((f) => f.desde as string)
  return ds.length ? ds.sort()[0] : null
}

const PESO: Record<MiniPonto['estado'], number> = { parada: 0, rodando: 1, sua: 2, outro: 3 }

/**
 * As linhas do mini-mapa: a espinha (y=0) e cada ramo; um desvio (y<0) não ganha segmento — os itens dele viram
 * pontos na coluna dele, na linha da espinha (ficam debaixo da etapa de onde saem). Itens concluídos não entram.
 */
export function miniMapa(p: ApMapaProjeto, olhar?: Olhar): { w: number; h: number; segmentos: MiniSegmento[]; pontos: MiniPonto[] } {
  const linhas = [0, ...p.ramos.map((r) => r.y).sort((a, b) => a - b)]
  const linhaDe = (y: number) => Math.max(0, linhas.indexOf(y < 0 ? 0 : y))
  const x0 = p.grade.x_min
  const cols = p.grade.x_max - x0 + 1
  const px = (x: number) => 2 + (x - x0) * MINI_COL
  const py = (l: number) => 2 + l * MINI_LINHA
  const segmentos = p.nos
    .filter((n) => n.y >= 0)
    .map((n) => ({ id: n.id, rotulo: n.rotulo, ator: n.ator, fim: n.fim, x: px(n.x), y: py(linhaDe(n.y)) }))
  const no = new Map(p.nos.map((n) => [n.id, n]))
  const pilhas = new Map<string, { x: number; l: number; fs: ApFicha[] }>()
  for (const f of p.fichas) {
    const n = no.get(f.no)
    if (!n || f.fim || n.fim) continue
    const l = linhaDe(n.y)
    const k = `${n.x}:${l}`
    const pi = pilhas.get(k) ?? { x: n.x, l, fs: [] }
    pi.fs.push(f)
    pilhas.set(k, pi)
  }
  const pontos: MiniPonto[] = []
  for (const [k, pi] of pilhas) {
    const fs = [...pi.fs].sort((a, b) => PESO[estadoDaFicha(a, olhar)] - PESO[estadoDaFicha(b, olhar)])
    fs.slice(0, MINI_PONTOS).forEach((f, i) => {
      const mais = i === MINI_PONTOS - 1 && fs.length > MINI_PONTOS ? fs.length - (MINI_PONTOS - 1) : 0
      pontos.push({
        chave: `${k}:${i}`,
        x: px(pi.x) + MINI_SEG / 2,
        y: py(pi.l) + MINI_BARRA + 4 + i * (MINI_PONTO + 1) + MINI_PONTO / 2,
        estado: estadoDaFicha(f, olhar),
        mais,
      })
    })
  }
  return { w: 4 + (cols - 1) * MINI_COL + MINI_SEG, h: 4 + linhas.length * MINI_LINHA, segmentos, pontos }
}
