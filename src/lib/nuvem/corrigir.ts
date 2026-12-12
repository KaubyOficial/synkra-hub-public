/**
 * As horas certas (docs/nuvem/08-respostas.md, §3).
 *
 * O PC não sobe a chave de novo só porque a hora mudou: `gerado_em`, `daemon.ultimo_tick` e `dados_de`
 * valem a hora do ÚLTIMO ENVIO daquela chave, que pode ser velha ou parecer nova sem ser. A hora de leitura
 * verdadeira vem da chave `/_leitura`. Esta função põe a hora certa em toda resposta lida do `snapshot`:
 *
 *   · `gerado_em` e `daemon.ultimo_tick`            ← `_leitura.ultimo_tick`
 *   · `grupos[].dados_de` e `projetos[].dados_de`   ← `_leitura.dados_de[projeto]`
 *
 * Sem a hora na leitura, o campo fica vazio: nunca se mostra uma hora nova para um dado velho.
 */

export interface Leitura {
  versao?: string
  /** quando o PC leu as fontes pela última vez (não a hora do envio) */
  ultimo_tick: string | null
  gerado_em?: string
  pausado?: boolean
  tick_segundos?: number | null
  dados_de?: Record<string, string | null>
  /** épico 09: a troca de dono não pôde ser baixada neste tick («donos: última cópia de 14:03, sem rede»); null = tudo certo */
  donos_aviso?: string | null
}

type Obj = Record<string, unknown>

const ehObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

export function lerLeitura(dados: unknown): Leitura | null {
  if (!ehObj(dados)) return null
  const tick = typeof dados.ultimo_tick === 'string' ? dados.ultimo_tick : null
  return {
    versao: typeof dados.versao === 'string' ? dados.versao : undefined,
    ultimo_tick: tick,
    gerado_em: typeof dados.gerado_em === 'string' ? dados.gerado_em : undefined,
    pausado: typeof dados.pausado === 'boolean' ? dados.pausado : undefined,
    tick_segundos: typeof dados.tick_segundos === 'number' ? dados.tick_segundos : null,
    dados_de: ehObj(dados.dados_de) ? (dados.dados_de as Record<string, string | null>) : undefined,
    donos_aviso: typeof dados.donos_aviso === 'string' && dados.donos_aviso ? dados.donos_aviso : null,
  }
}

function dadosDeDoProjeto(leitura: Leitura | null, projeto: unknown): string | null {
  if (!leitura?.dados_de || typeof projeto !== 'string') return null
  return leitura.dados_de[projeto] ?? null
}

function corrigirLista(lista: unknown, chaveId: 'projeto' | 'id', leitura: Leitura | null): unknown {
  if (!Array.isArray(lista)) return lista
  return lista.map((p) => {
    if (!ehObj(p)) return p
    const novo: Obj = { ...p }
    if ('dados_de' in novo) novo.dados_de = dadosDeDoProjeto(leitura, novo[chaveId] ?? novo.projeto ?? novo.id)
    // o mapa traz o grafo inteiro de cada projeto, cada um com o seu `gerado_em`
    if ('gerado_em' in novo) novo.gerado_em = leitura?.ultimo_tick ?? ''
    return novo
  })
}

/**
 * Chaves cujo `gerado_em` NÃO é o do tick do autopilot: o do placar é a hora em que o coletor gravou o arquivo (às 07:30 e
 * às 13:15), que a tela compara com o relógio para dizer «a coleta não rodou». Trocá-lo pela hora do tick esconderia isso.
 */
const SEM_CORRECAO = new Set(['/_leitura', '/autopilot/placar'])

export function corrigir(chave: string, dados: unknown, leitura: Leitura | null): unknown {
  if (SEM_CORRECAO.has(chave) || !ehObj(dados)) return dados
  const novo: Obj = { ...dados }
  if ('gerado_em' in novo) novo.gerado_em = leitura?.ultimo_tick ?? ''
  if (ehObj(novo.daemon) && 'ultimo_tick' in novo.daemon) {
    novo.daemon = { ...novo.daemon, ultimo_tick: leitura?.ultimo_tick ?? null }
  }
  if ('grupos' in novo) novo.grupos = corrigirLista(novo.grupos, 'projeto', leitura)
  if ('projetos' in novo) novo.projetos = corrigirLista(novo.projetos, 'id', leitura)
  return novo
}
