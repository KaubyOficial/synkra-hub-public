import type { ApPendencias, ApSecao } from './autopilot.ts'

/**
 * EPIC 07 · 07.4 — o que o Início mostra de cara, lido do `PENDENCIAS.md`.
 * A API (`autopilot/pendencias.py`) já lê esse arquivo e entrega, nas duas seções-tabela, as células de cada linha
 * (`linhas`); aqui só se escolhe e se interpreta (data em PT, «vencida» pelo relógio). Seção ausente = nada (o cartão some).
 */
export interface Destaque {
  oQue: string
  tempo: string
  porQue: string
}

export interface DataFixa {
  /** o texto da célula «Data», sem o emoji/«VENCIDA» já escritos à mão */
  quando: string
  oQue: string
  projeto: string | null
  /** a data interpretada (dd/mm[/aaaa], meia-noite local) ou null se a célula não tem data legível */
  data: Date | null
  vencida: boolean
}

const sem = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

function secao(p: ApPendencias | null | undefined, prefixo: string): ApSecao | undefined {
  return p?.secoes?.find((s) => sem(s.titulo).startsWith(prefixo) && Array.isArray(s.linhas))
}

/** «🔥 Se você só fizer 1 coisa esta semana»: uma linha da tabela = | n | O quê | Tempo | Por quê |. */
export function destaquesDaSemana(p: ApPendencias | null | undefined): Destaque[] {
  const s = secao(p, 'se voce so fizer 1 coisa')
  if (!s?.linhas) return []
  return s.linhas
    .filter((c) => c.length >= 2 && c[1])
    .map((c) => ({ oQue: c[1], tempo: c[2] ?? '', porQue: c[3] ?? '' }))
}

/** dd/mm[/aaaa] → Date local (sem ano = o ano de `hoje`); null se não houver data válida. */
export function lerDataBR(texto: string, hoje: Date): Date | null {
  const m = /(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/.exec(texto)
  if (!m) return null
  const dia = Number(m[1])
  const mes = Number(m[2])
  const ano = m[3] ? Number(m[3]) : hoje.getFullYear()
  const d = new Date(ano, mes - 1, dia)
  // 31/02 vira março no Date: data impossível não conta
  return d.getFullYear() === ano && d.getMonth() === mes - 1 && d.getDate() === dia ? d : null
}

/** «🗓️ Datas que não são negociáveis»: vencida = data < hoje (dia inteiro; hoje ainda não venceu). */
export function datasFixas(p: ApPendencias | null | undefined, hoje: Date = new Date()): DataFixa[] {
  const s = secao(p, 'datas que nao sao negociaveis')
  if (!s?.linhas) return []
  const h0 = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate())
  return s.linhas
    .filter((c) => c.length >= 2 && (c[0] || c[1]))
    .map((c) => {
      const data = lerDataBR(c[0] ?? '', hoje)
      return {
        quando: (c[0] ?? '').replace(/^[^\p{L}\p{N}]+/u, '').replace(/\s*[—-]\s*VENCIDA\s*$/i, ''),
        oQue: c[1] ?? '',
        projeto: c[2] ? c[2] : null,
        data,
        // sem data legível, vale o que ele mesmo escreveu na célula
        vencida: data ? data < h0 : /vencida/i.test(c[0] ?? ''),
      }
    })
}
