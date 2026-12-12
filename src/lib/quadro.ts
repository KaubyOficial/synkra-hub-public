import type { ApInboxGrupo, ApItem } from './autopilot.ts'

/**
 * EPIC 07 · 07.5 — o resumo de um projeto no quadro «Esperando você»: o que é dele, o que está com outra pessoa
 * e há quanto tempo o mais antigo espera (cor por idade). Tudo sai do `inbox` que a API já entrega.
 */
export type CorIdade = 'verde' | 'amarelo' | 'vermelho' | 'sem'

export interface ResumoGrupo {
  projeto: string
  /** esperando VOCÊ (o `total` do grupo da API: já exclui terceiro e «ninguém roda») */
  esperando: number
  /** com outra pessoa, por quem (`quem` do item: «a sócia») */
  terceiros: { quem: string; n: number }[]
  /** total com outra pessoa (= `terceiros` do grupo) */
  comTerceiros: number
  /** ISO do item mais antigo que espera (seu ou de terceiro; «ninguém roda» não conta) */
  maisAntigo: string | null
  idadeMs: number | null
  cor: CorIdade
  erro: boolean
}

const DIA = 86_400_000

/** verde < 1 dia, amarelo < 3 dias, vermelho ≥ 3 dias; sem data = neutro. */
export function corDaIdade(ms: number | null): CorIdade {
  if (ms == null) return 'sem'
  if (ms < DIA) return 'verde'
  if (ms < 3 * DIA) return 'amarelo'
  return 'vermelho'
}

export function resumirGrupo(g: ApInboxGrupo, agora = Date.now()): ResumoGrupo {
  const itens: ApItem[] = g.etapas.filter((e) => !e.sem_dono).flatMap((e) => e.itens)
  let antigo: number | null = null
  let antigoIso: string | null = null
  for (const it of itens) {
    const t = it.desde ? new Date(it.desde).getTime() : NaN
    if (!Number.isNaN(t) && (antigo === null || t < antigo)) {
      antigo = t
      antigoIso = it.desde
    }
  }
  const porQuem = new Map<string, number>()
  for (const it of itens) if (it.de_terceiro) porQuem.set(it.quem ?? 'outra pessoa', (porQuem.get(it.quem ?? 'outra pessoa') ?? 0) + 1)
  const idadeMs = antigo === null ? null : Math.max(0, agora - antigo)
  return {
    projeto: g.projeto,
    esperando: g.total,
    terceiros: [...porQuem].map(([quem, n]) => ({ quem, n })),
    comTerceiros: g.terceiros ?? 0,
    maisAntigo: antigoIso,
    idadeMs,
    cor: corDaIdade(idadeMs),
    erro: !!g.erro,
  }
}

/** Os blocos do quadro: só projeto com coisa esperando (sua ou de terceiro), o mais antigo primeiro. */
export function quadro(grupos: ApInboxGrupo[], agora = Date.now()): ResumoGrupo[] {
  return grupos
    .map((g) => resumirGrupo(g, agora))
    .filter((r) => r.esperando > 0 || r.comTerceiros > 0 || r.maisAntigo !== null)
    .sort((a, b) => (b.idadeMs ?? -1) - (a.idadeMs ?? -1) || a.projeto.localeCompare(b.projeto))
}

/**
 * O projeto pausado do autopilot (`kappa`, `sigma`, `theta`) que corresponde ao projeto do hub
 * (`proj-kappa`, `proj-sigma`, `proj-theta`): o id do autopilot é uma sequência de
 * segmentos do id do hub. Serve para pôr a nota/doc de retomada no card da prateleira «Pausados».
 */
export function casaPausado(hubId: string, apId: string): boolean {
  const n = (s: string) => `-${s.replace(/_/g, '-').toLowerCase()}-`
  return n(hubId).includes(n(apId))
}
