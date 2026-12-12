import { useNuvemStore, type Pulso } from '../../store/useNuvemStore.ts'
import { useAgora } from '../../lib/useAgora.ts'
import { totalDivergentes, useDonosNuvem } from '../../lib/nuvem/donosDados.ts'

export { useAgora }

/** Mais velho que isso (minutos), o PC do Alex está desligado/sem internet ou a leitura está parada. */
export const LIMITE_MINUTOS = 3

export function minutosDesde(iso: string | null, agora: number): number | null {
  if (!iso) return null
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return null
  return Math.max(0, Math.round((agora - t) / 60_000)) // arredonda como `desde()`: a faixa e «lido há N min» não discordam
}

/** «12 min», «3 h», «2 d»: a idade em palavras simples. */
export function idadeEmTexto(min: number): string {
  if (min < 60) return `${min} min`
  if (min < 60 * 48) return `${Math.round(min / 60)} h`
  return `${Math.round(min / 1440)} d`
}

export interface LinhaFaixa {
  id: string
  texto: string
  /** `critico` = o que se vê é velho ou não existe; `info` = só um aviso */
  tom: 'critico' | 'info'
}

/**
 * O que a faixa do topo diz (puro, para testar):
 *  · tabela `batimento` vazia  → «o PC ainda não enviou nada»
 *  · `visto_em` com mais de 3 min → «Produção lida há N min — o PC do Alex está desligado ou sem internet»
 *    (N = a idade da última LEITURA, `_leitura.ultimo_tick`, não a do último envio)
 *  · o PC envia (visto_em recente) mas a leitura está velha → diz a idade real da leitura
 */
export function linhasDaFaixa(p: Pulso | null, conexaoOk: boolean, agora: number, donosAguardando = 0): LinhaFaixa[] {
  const linhas: LinhaFaixa[] = []
  if (!conexaoOk) {
    linhas.push({
      id: 'sem-internet',
      tom: 'info',
      texto: 'Sem internet neste aparelho: estou mostrando o que já estava carregado e tentando de novo.',
    })
  }
  if (!p) return linhas
  if (!p.temBatimento) {
    linhas.push({
      id: 'sem-envio',
      tom: 'critico',
      texto: 'O PC ainda não enviou nada. Quando o PC do Alex ligar e enviar, a produção aparece aqui.',
    })
    return linhas
  }
  const visto = minutosDesde(p.visto_em, agora)
  const lido = minutosDesde(p.ultimo_tick, agora)
  const pcFora = visto === null || visto > LIMITE_MINUTOS
  if (pcFora) {
    linhas.push({
      id: 'pc-fora',
      tom: 'critico',
      texto:
        lido !== null
          ? `Produção lida há ${idadeEmTexto(lido)} — o PC do Alex está desligado ou sem internet`
          : `O PC do Alex está desligado ou sem internet${visto !== null ? ` (último sinal há ${idadeEmTexto(visto)})` : ''}`,
    })
    if (donosAguardando > 0) {
      // 09.2: o mapa já mostra o dono novo (lido direto da nuvem), mas quem põe a pendência na lista de cada um é o PC
      linhas.push({
        id: 'donos-aguardando',
        tom: 'info',
        texto: `${donosAguardando === 1 ? 'Uma troca de dono já vale no mapa' : `${donosAguardando} trocas de dono já valem no mapa`}, mas a pendência só muda na lista de cada um quando o PC do Alex voltar.`,
      })
    }
    return linhas
  }
  if (lido === null) {
    linhas.push({ id: 'sem-leitura', tom: 'critico', texto: 'O PC do Alex está ligado, mas ainda não leu a produção.' })
  } else if (lido > LIMITE_MINUTOS) {
    linhas.push({
      id: 'leitura-velha',
      tom: 'critico',
      texto: `O PC do Alex está ligado, mas a produção só foi lida há ${idadeEmTexto(lido)} — o que você vê pode estar atrasado.`,
    })
  }
  if (p.pausado) {
    linhas.push({
      id: 'pausado',
      tom: 'info',
      texto: 'O autopilot está pausado: não começa nada sozinho, mas o que você clicar no site ou no painel roda. Retome em Configurações.',
    })
  }
  if (p.donos_aviso) {
    // épico 09: o PC está de pé mas não conseguiu baixar a troca de dono — usa a última cópia; a pendência pode estar na pessoa antiga
    linhas.push({ id: 'donos-copia', tom: 'info', texto: p.donos_aviso })
  }
  return linhas
}

/** A faixa do topo no modo nuvem (no lugar da do autopilot local, que fala de «daemon» e «tarefa agendada»). */
export function FaixaNuvem() {
  const pulso = useNuvemStore((s) => s.pulso)
  const conexao = useNuvemStore((s) => s.conexao)
  const aguardando = useDonosNuvem((s) => totalDivergentes(s.divergentes))
  const agora = useAgora()
  const linhas = linhasDaFaixa(pulso, conexao, agora, aguardando)
  return (
    <div role="status" aria-live="polite" data-testid="faixa-nuvem">
      {linhas.map((l) => (
        <div
          key={l.id}
          data-testid={`faixa-${l.id}`}
          className="px-4 py-2 text-sm"
          style={{
            background: `color-mix(in srgb, ${l.tom === 'critico' ? 'var(--color-st-wip)' : 'var(--color-st-needs)'} 20%, var(--bg))`,
          }}
        >
          {l.tom === 'critico' ? '⚠️ ' : ''}
          {l.texto}
        </div>
      ))}
    </div>
  )
}
