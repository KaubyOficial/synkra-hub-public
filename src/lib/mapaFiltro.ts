/**
 * Épico 04 · 04.3 — o filtro do mapa (e das listas da tela do projeto). Mora na URL (`?ver=meus`), como os
 * filtros do Board: o link copiado abre a mesma visão. Um filtro por vez: «só X».
 */
export type FiltroMapa = 'meus' | 'rodando' | 'parados'

export const FILTROS: { id: FiltroMapa; rotulo: string; dica: string }[] = [
  { id: 'meus', rotulo: 'só os meus', dica: 'itens que esperam você' },
  { id: 'rodando', rotulo: 'só rodando', dica: 'itens com um job vivo agora' },
  { id: 'parados', rotulo: 'só parados', dica: 'itens com uma parada aberta' },
]

export function lerFiltro(v: string | null | undefined): FiltroMapa | null {
  return FILTROS.some((f) => f.id === v) ? (v as FiltroMapa) : null
}

/** O que o filtro olha num item ou numa ficha. */
export interface Filtravel {
  dele: boolean
  rodando: boolean
  parada: boolean
}

export function passa(x: Filtravel, f: FiltroMapa | null): boolean {
  if (f === 'meus') return x.dele
  if (f === 'rodando') return x.rodando
  if (f === 'parados') return x.parada
  return true
}

export function contar(xs: Filtravel[]): Record<FiltroMapa, number> {
  return {
    meus: xs.filter((x) => x.dele).length,
    rodando: xs.filter((x) => x.rodando).length,
    parados: xs.filter((x) => x.parada).length,
  }
}
