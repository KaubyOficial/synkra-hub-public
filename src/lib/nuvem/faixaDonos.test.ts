import { describe, expect, it } from 'vitest'
import { linhasDaFaixa } from '../../components/nuvem/FaixaNuvem.tsx'
import { lerLeitura } from './corrigir.ts'
import type { Pulso } from '../../store/useNuvemStore.ts'

// Épico 09 · 09.1 — a faixa avisa quando o PC não conseguiu baixar a troca de dono por etapa e usa a última cópia.
const AGORA = Date.parse('2026-12-02T14:05:00-03:00')
const min = (n: number) => new Date(AGORA - n * 60_000).toISOString()
const pulso = (extra: Partial<Pulso> = {}): Pulso => ({ temBatimento: true, visto_em: min(1), ultimo_tick: min(1), pausado: false, ...extra })

describe('faixa: aviso da troca de dono (donos_aviso)', () => {
  it('a leitura do PC leva o aviso adiante; sem aviso (ou vazio) vira null', () => {
    expect(lerLeitura({ ultimo_tick: min(1), donos_aviso: 'donos: última cópia de 14:03, sem rede' })?.donos_aviso).toBe('donos: última cópia de 14:03, sem rede')
    expect(lerLeitura({ ultimo_tick: min(1), donos_aviso: null })?.donos_aviso).toBeNull()
    expect(lerLeitura({ ultimo_tick: min(1), donos_aviso: '' })?.donos_aviso).toBeNull()
    expect(lerLeitura({ ultimo_tick: min(1) })?.donos_aviso).toBeNull()
    expect(lerLeitura({ ultimo_tick: min(1), donos_aviso: 42 })?.donos_aviso).toBeNull()
  })

  it('com o PC de pé e o aviso, a faixa mostra a frase do PC como informação (não como alarme)', () => {
    const l = linhasDaFaixa(pulso({ donos_aviso: 'donos: última cópia de 14:03, sem rede' }), true, AGORA)
    expect(l).toEqual([{ id: 'donos-copia', tom: 'info', texto: 'donos: última cópia de 14:03, sem rede' }])
  })

  it('sem aviso a faixa fica como estava (nenhuma linha)', () => {
    expect(linhasDaFaixa(pulso(), true, AGORA)).toEqual([])
    expect(linhasDaFaixa(pulso({ donos_aviso: null }), true, AGORA)).toEqual([])
  })

  it('o aviso convive com «pausado» e some quando o PC está fora (o que vale é «PC desligado»)', () => {
    const l = linhasDaFaixa(pulso({ pausado: true, donos_aviso: 'donos: nenhuma cópia e sem rede — vale o padrão do registro' }), true, AGORA)
    expect(l.map((x) => x.id)).toEqual(['pausado', 'donos-copia'])
    const fora = linhasDaFaixa(pulso({ visto_em: min(30), ultimo_tick: min(30), donos_aviso: 'donos: x' }), true, AGORA)
    expect(fora.map((x) => x.id)).toEqual(['pc-fora'])
  })
})
