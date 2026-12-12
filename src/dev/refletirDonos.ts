import type { ApComTerceiro, ApInbox, ApItem } from '../lib/autopilot.ts'
import type { LinhaDono } from '../lib/donos.ts'
import type { Dono } from '../lib/pessoa.ts'

/**
 * O «PC» do modo demonstração baixando a tabela `donos` e refazendo a lista de pendências (o que o trabalhador faz de verdade
 * a cada tick, `dono_do_item` no Python): cada item da etapa trocada passa a esperar o dono novo. Item parado vai para a pessoa
 * dona (ou, com terceiro/automático, para o `responsavel`); item com job vivo é da máquina. Sem linha = o dono de antes.
 */
export function inboxComDonos(inbox: ApInbox, linhas: readonly LinhaDono[], agora = Date.now()): ApInbox {
  const por = new Map(linhas.map((l) => [`${l.projeto}|${l.etapa}`, l]))
  const DIA = 86_400_000
  const comTerceiros: ApComTerceiro[] = []
  /** os dias inteiros na etapa e se passou do prazo (mais que `prazo_dias` dias de 24 h) */
  const prazo = (it: ApItem, l: LinhaDono | undefined) => {
    const t = it.desde ? Date.parse(it.desde) : Number.NaN
    const passou = Number.isNaN(t) ? null : agora - t
    const p = l?.dono === 'terceiro' ? l.prazo_dias : null
    return { dias: passou === null ? null : Math.max(0, Math.floor(passou / DIA)), prazo: p, vencido: !!p && passou !== null && passou > p * DIA }
  }
  const donoDe = (it: ApItem, l: LinhaDono | undefined): Dono => {
    if (!l || it.fim) return it.dono ?? 'maquina'
    if (it.parada) return l.dono === 'person_a' || l.dono === 'person_b' ? l.dono : l.responsavel
    if (it.detalhe?.job) return 'maquina'
    if (l.dono === 'terceiro' && prazo(it, l).vencido) return l.responsavel // «Cobrar <quem>»: do responsável
    return l.dono === 'auto' ? 'maquina' : l.dono
  }
  const grupos = inbox.grupos.map((g) => {
    const etapas = g.etapas.map((e) => ({
      ...e,
      itens: e.itens.map((it) => {
        const l = por.get(`${it.projeto}|${it.etapa}`)
        const dono = donoDe(it, l)
        const pz = prazo(it, l)
        const cobranca =
          l?.dono === 'terceiro' && pz.vencido && !it.parada && !it.detalhe?.job
            ? { quem: l.quem ?? '', dias: pz.dias ?? 0, prazo_dias: pz.prazo ?? 0, responsavel: l.responsavel }
            : null
        // «Com terceiros»: o item está na mão de um terceiro (a troca diz, ou o registro/demo já dizia), parado nem rodando
        const comTerceiro = (l ? l.dono === 'terceiro' : it.dono === 'terceiro') && !it.parada && !it.detalhe?.job && !it.fim
        if (comTerceiro && !e.sem_dono) {
          comTerceiros.push({
            projeto: it.projeto,
            item: it.item,
            etapa: it.etapa,
            rotulo: it.rotulo,
            titulo: it.detalhe?.titulo ?? '',
            quem: (l?.quem ?? it.quem) || null,
            desde: it.desde,
            dias: pz.dias,
            prazo_dias: pz.prazo,
            vencido: pz.vencido,
            responsavel: l?.responsavel ?? 'person_a',
          })
        }
        return { ...it, dono, cobranca, dele: dono === 'person_a', de_terceiro: dono === 'person_b' || dono === 'terceiro' }
      }),
    }))
    const itens = etapas.filter((e) => !e.sem_dono).flatMap((e) => e.itens)
    const n = (d: Dono) => itens.filter((i) => i.dono === d).length
    return { ...g, etapas, total: n('person_a'), terceiros: n('person_b') + n('terceiro'), por_dono: { person_a: n('person_a'), person_b: n('person_b'), terceiro: n('terceiro') } }
  })
  const soma = (k: 'person_a' | 'person_b' | 'terceiro') => grupos.reduce((s, g) => s + g.por_dono[k], 0)
  comTerceiros.sort((a, b) => Number(b.vencido) - Number(a.vencido) || (b.dias ?? 0) - (a.dias ?? 0))
  return { ...inbox, grupos, com_terceiros: comTerceiros, total: soma('person_a'), terceiros: soma('person_b') + soma('terceiro'), por_dono: { person_a: soma('person_a'), person_b: soma('person_b'), terceiro: soma('terceiro') } }
}
