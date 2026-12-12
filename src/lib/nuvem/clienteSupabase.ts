import type { SupabaseClient } from '@supabase/supabase-js'
import type { LinhaDono } from '../donos.ts'
import type { LinhaFeito, LinhaProcesso } from '../processos.ts'
import { APROVACOES_DURAVEIS } from './visto.ts'
import {
  ErroNuvem,
  type AndamentoComando,
  type Batimento,
  type ClienteNuvem,
  type Comando,
  type EscopoLinks,
  type LinhaLink,
  type LinhaSnapshot,
  type MetaSnapshot,
  type NovoComando,
  type Pessoa,
  type SessaoNuvem,
} from './tipos.ts'

/**
 * O cliente de verdade: Supabase por trás da interface `ClienteNuvem`.
 * Só este arquivo conhece o `supabase-js` (e ele só entra no pacote do modo nuvem: `abrirCliente` é
 * chamado por import dinâmico em `src/nuvem/Raiz.tsx`).
 */

/** Linhas por pedido da tabela `links` (o limite padrão do Supabase) e o teto de páginas (50 000 linhas). */
export const PAGINA_LINKS = 1000
export const MAX_PAGINAS_LINKS = 50

const COLUNAS_DONOS = 'projeto,etapa,dono,quem,prazo_dias,responsavel,atualizado_por,atualizado_em'
const COLUNAS_PROCESSOS = 'id,area,nome,instrucao,link,dono,quem,responsavel,cadencia,dia,prazo,ativo,parou_em,atualizado_por,atualizado_em'
const COLUNAS_COMANDO = 'id,criado_por,criado_em,tipo,nome,projeto,item,args,status,mensagem,executado_em'

/** Uma consulta `in (...)` vai na URL: lotes pequenos para não estourar o limite do endereço. */
export function lotes(chaves: string[], maxChars = 3500, maxItens = 60): string[][] {
  const out: string[][] = []
  let atual: string[] = []
  let tam = 0
  for (const c of chaves) {
    const t = c.length + 3
    if (atual.length && (tam + t > maxChars || atual.length >= maxItens)) {
      out.push(atual)
      atual = []
      tam = 0
    }
    atual.push(c)
    tam += t
  }
  if (atual.length) out.push(atual)
  return out
}

interface ErroBruto {
  message?: string
  code?: string
  status?: number
  name?: string
}

/** Traduz o erro do Supabase para uma frase em português e diz se o servidor respondeu ou se a rede caiu. */
export function traduzirErro(e: unknown, status?: number): ErroNuvem {
  if (e instanceof ErroNuvem) return e
  const b = (e && typeof e === 'object' ? e : { message: String(e) }) as ErroBruto
  const msg = String(b.message ?? '')
  const baixo = msg.toLowerCase()
  const st = status ?? b.status
  const semResposta =
    st === 0 ||
    b.name === 'AuthRetryableFetchError' ||
    /failed to fetch|fetch failed|networkerror|network request failed|load failed|timeout|timed out/.test(baixo)
  if (semResposta) return new ErroNuvem('rede', 'Sem conexão com a internet. Tente de novo em instantes.', false)
  if (/invalid login credentials|invalid_credentials/.test(baixo) || b.code === 'invalid_credentials')
    return new ErroNuvem('credenciais', 'E-mail ou senha incorretos.')
  if (st === 429 || /rate limit|too many/.test(baixo) || b.code === 'over_request_rate_limit')
    return new ErroNuvem('limite', 'Muitas tentativas seguidas. Espere um minuto e tente de novo.')
  if (st === 401 || /jwt|not authenticated|invalid refresh token|refresh_token|session/.test(baixo))
    return new ErroNuvem('sessao', 'Sua sessão venceu. Entre de novo.')
  if (st === 403 || b.code === '42501' || /row-level security|permission denied/.test(baixo))
    return new ErroNuvem('permissao', 'Esta conta não tem permissão para isso.')
  return new ErroNuvem('outro', 'Não deu certo agora. Tente de novo em instantes.')
}

/** Duas recusas do banco que a pessoa precisa ouvir com as palavras certas (a tabela `processos`). */
function recusaDoProcesso(r: { error: unknown }): void {
  const e = r.error as ErroBruto | null
  if (!e) return
  if (e.code === '23505') throw new ErroNuvem('outro', 'Já existe um processo com este nome nesta área.')
  if (e.code === '23503') throw new ErroNuvem('outro', 'Este processo já tem histórico de «feito»: pause em vez de apagar.')
}

interface Resposta<T> {
  data: T | null
  error: unknown
  status?: number
}

function aberto<T>(r: Resposta<T>): T {
  if (r.error) throw traduzirErro(r.error, r.status)
  return (r.data ?? ([] as unknown)) as T
}

export function criarClienteSupabase(sb: SupabaseClient): ClienteNuvem {
  const esperar = async <T>(p: PromiseLike<Resposta<T>>): Promise<Resposta<T>> => {
    try {
      return await p
    } catch (e) {
      throw traduzirErro(e)
    }
  }
  const comoSessao = (s: { user: { id: string; email?: string } } | null): SessaoNuvem | null =>
    s ? { userId: s.user.id, email: s.user.email ?? null } : null

  return {
    async sessao() {
      try {
        const { data, error } = await sb.auth.getSession()
        if (error) return null
        return comoSessao(data.session)
      } catch {
        return null
      }
    },
    aoMudarSessao(cb) {
      const { data } = sb.auth.onAuthStateChange((evento, session) => cb(comoSessao(session), evento))
      return () => data.subscription.unsubscribe()
    },
    async entrar(email, senha) {
      try {
        const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password: senha })
        if (error) throw traduzirErro(error, (error as ErroBruto).status)
      } catch (e) {
        throw traduzirErro(e)
      }
    },
    async sair() {
      try {
        const { error } = await sb.auth.signOut()
        if (error) await sb.auth.signOut({ scope: 'local' }) // sem rede: sai pelo menos deste aparelho
      } catch {
        await sb.auth.signOut({ scope: 'local' }).catch(() => undefined)
      }
    },
    async pessoas() {
      const r = await esperar(sb.from('pessoas').select('id,nome,apelidos') as unknown as PromiseLike<Resposta<Pessoa[]>>)
      return aberto(r).map((p) => ({ id: p.id, nome: p.nome, apelidos: p.apelidos ?? [] }))
    },
    async metaSnapshot(chaves) {
      const out: MetaSnapshot[] = []
      for (const lote of lotes(chaves)) {
        const r = await esperar(
          sb.from('snapshot').select('chave,atualizado_em').in('chave', lote) as unknown as PromiseLike<Resposta<MetaSnapshot[]>>,
        )
        out.push(...aberto(r))
      }
      return out
    },
    async lerSnapshot(chaves) {
      const out: LinhaSnapshot[] = []
      for (const lote of lotes(chaves)) {
        const r = await esperar(
          sb.from('snapshot').select('chave,dados,atualizado_em').in('chave', lote) as unknown as PromiseLike<Resposta<LinhaSnapshot[]>>,
        )
        out.push(...aberto(r))
      }
      return out
    },
    async batimento() {
      const r = await esperar(
        sb.from('batimento').select('visto_em,daemon,versao').eq('id', 1).maybeSingle() as unknown as PromiseLike<Resposta<Batimento>>,
      )
      if (r.error) throw traduzirErro(r.error, r.status)
      return r.data ?? null
    },
    async lerLinks(escopo: EscopoLinks) {
      // O Supabase corta cada resposta em PAGINA_LINKS linhas (1000 por padrão): lê página a página, em ordem estável, e só
      // para numa página VAZIA — nunca confia que uma página curta seja a última. Uma falha no meio levanta (nada de meia lista).
      // A página seguinte começa onde a anterior TERMINOU (linhas recebidas), nunca num tamanho fixo: um servidor que corta em 500
      // não pode fazer a leitura pular as linhas 500–999.
      const out: LinhaLink[] = []
      let desde = 0
      for (let n = 0; n < MAX_PAGINAS_LINKS; n++) {
        const base = sb.from('links').select('projeto,item,nome,url,rotulo')
        const filtrado = 'hub' in escopo ? base.eq('item', '') : base.eq('projeto', escopo.projeto).neq('item', '')
        const q = filtrado.order('projeto').order('item').order('nome').range(desde, desde + PAGINA_LINKS - 1)
        const pagina = aberto(await esperar(q as unknown as PromiseLike<Resposta<LinhaLink[]>>))
        if (!pagina.length) return out
        out.push(...pagina)
        desde += pagina.length
      }
      throw new ErroNuvem('outro', 'Não deu certo agora. Tente de novo em instantes.')
    },
    async lerDonos() {
      // página a página, em ordem estável, até uma página vazia (o Supabase corta cada resposta em PAGINA_LINKS linhas)
      const out: LinhaDono[] = []
      let de = 0
      for (let n = 0; n < MAX_PAGINAS_LINKS; n++) {
        const q = sb.from('donos').select(COLUNAS_DONOS).order('projeto').order('etapa').range(de, de + PAGINA_LINKS - 1)
        const pagina = aberto(await esperar(q as unknown as PromiseLike<Resposta<LinhaDono[]>>))
        if (!pagina.length) return out
        out.push(...pagina)
        de += pagina.length
      }
      throw new ErroNuvem('outro', 'Não deu certo agora. Tente de novo em instantes.')
    },
    async gravarDonos(linhas) {
      if (!linhas.length) return
      // SÓ estas colunas (o `atualizado_por`/`atualizado_em` são do banco). Um único upsert em lote: o banco grava tudo ou nada.
      const corpo = linhas.map((l) => ({
        projeto: l.projeto,
        etapa: l.etapa,
        dono: l.dono,
        quem: l.quem,
        prazo_dias: l.prazo_dias,
        responsavel: l.responsavel,
      }))
      const r = await esperar(
        sb.from('donos').upsert(corpo, { onConflict: 'projeto,etapa' }).select('projeto') as unknown as PromiseLike<Resposta<{ projeto: string }[]>>,
      )
      if (aberto(r).length !== linhas.length) throw new ErroNuvem('permissao', 'Esta conta não tem permissão para isso.')
    },
    async apagarDonos(projetos, etapa) {
      if (!projetos.length) return
      const r = await esperar(
        sb.from('donos').delete().eq('etapa', etapa).in('projeto', projetos).select('projeto') as unknown as PromiseLike<Resposta<{ projeto: string }[]>>,
      )
      aberto(r)
    },
    async lerProcessos() {
      // página a página, em ordem estável, até uma página vazia (o Supabase corta cada resposta em PAGINA_LINKS linhas)
      const out: LinhaProcesso[] = []
      let de = 0
      for (let n = 0; n < MAX_PAGINAS_LINKS; n++) {
        const q = sb.from('processos').select(COLUNAS_PROCESSOS).order('area').order('nome').order('id').range(de, de + PAGINA_LINKS - 1)
        const pagina = aberto(await esperar(q as unknown as PromiseLike<Resposta<LinhaProcesso[]>>))
        if (!pagina.length) return out
        out.push(...pagina)
        de += pagina.length
      }
      throw new ErroNuvem('outro', 'Não deu certo agora. Tente de novo em instantes.')
    },
    async lerFeitos() {
      const out: LinhaFeito[] = []
      let de = 0
      for (let n = 0; n < MAX_PAGINAS_LINKS; n++) {
        const q = sb
          .from('processo_feitos')
          .select('processo_id,periodo,feito_por,feito_em,nota')
          .order('processo_id')
          .order('periodo')
          .range(de, de + PAGINA_LINKS - 1)
        const pagina = aberto(await esperar(q as unknown as PromiseLike<Resposta<LinhaFeito[]>>))
        if (!pagina.length) return out
        out.push(...pagina)
        de += pagina.length
      }
      throw new ErroNuvem('outro', 'Não deu certo agora. Tente de novo em instantes.')
    },
    async criarProcesso(c) {
      // SÓ as colunas do formulário: `id`, quem e quando são do banco
      const r = await esperar(sb.from('processos').insert(c).select('id') as unknown as PromiseLike<Resposta<{ id: string }[]>>)
      recusaDoProcesso(r)
      if (aberto(r).length === 0) throw new ErroNuvem('permissao', 'Esta conta não tem permissão para isso.')
    },
    async mudarProcesso(id, c) {
      const r = await esperar(sb.from('processos').update(c).eq('id', id).select('id') as unknown as PromiseLike<Resposta<{ id: string }[]>>)
      recusaDoProcesso(r)
      if (aberto(r).length === 0) throw new ErroNuvem('permissao', 'Esta conta não tem permissão para isso, ou o processo foi apagado.')
    },
    async apagarProcesso(id) {
      const r = await esperar(sb.from('processos').delete().eq('id', id).select('id') as unknown as PromiseLike<Resposta<{ id: string }[]>>)
      recusaDoProcesso(r)
      aberto(r)
    },
    async marcarFeito(f) {
      const r = await esperar(
        sb
          .from('processo_feitos')
          .upsert({ processo_id: f.processo_id, periodo: f.periodo, nota: f.nota }, { onConflict: 'processo_id,periodo' })
          .select('processo_id') as unknown as PromiseLike<Resposta<{ processo_id: string }[]>>,
      )
      if (aberto(r).length === 0) throw new ErroNuvem('permissao', 'Esta conta não tem permissão para isso.')
    },
    async desmarcarFeito(processoId, periodo) {
      const r = await esperar(
        sb.from('processo_feitos').delete().eq('processo_id', processoId).eq('periodo', periodo).select('processo_id') as unknown as PromiseLike<
          Resposta<{ processo_id: string }[]>
        >,
      )
      aberto(r)
    },
    async inserirComando(c: NovoComando & { criado_por: string }) {
      // SÓ estas colunas: o resto (id, criado_em, mensagem, executado_em) o banco preenche.
      const linha = { criado_por: c.criado_por, tipo: c.tipo, nome: c.nome, projeto: c.projeto, item: c.item, args: c.args }
      const r = await esperar(
        sb.from('comandos').insert(linha).select('id').single() as unknown as PromiseLike<Resposta<{ id: number }>>,
      )
      if (r.error || !r.data) throw traduzirErro(r.error ?? new Error('sem resposta'), r.status)
      return Number(r.data.id)
    },
    async comandosRecentes(desdeISO, limite) {
      const r = await esperar(
        sb
          .from('comandos')
          .select(COLUNAS_COMANDO)
          .gte('criado_em', desdeISO)
          .order('id', { ascending: false })
          .limit(limite) as unknown as PromiseLike<Resposta<Comando[]>>,
      )
      return aberto(r)
    },
    async comandosDuraveisAbertos() {
      // Fora do corte de 24 h da carga inicial: a aprovação feita com o PC desligado continua à vista, de quem a fez e da outra pessoa.
      const r = await esperar(
        sb
          .from('comandos')
          .select(COLUNAS_COMANDO)
          .eq('tipo', 'acao')
          .in('nome', Object.keys(APROVACOES_DURAVEIS))
          .in('status', ['pendente', 'executando'])
          .order('id', { ascending: true })
          .limit(100) as unknown as PromiseLike<Resposta<Comando[]>>,
      )
      return aberto(r)
    },
    async comandosNovos(depoisDoId) {
      const r = await esperar(
        sb
          .from('comandos')
          .select(COLUNAS_COMANDO)
          .gt('id', depoisDoId)
          .order('id', { ascending: true })
          .limit(200) as unknown as PromiseLike<Resposta<Comando[]>>,
      )
      return aberto(r)
    },
    async comandosPorId(ids) {
      if (!ids.length) return []
      const r = await esperar(
        sb.from('comandos').select('id,status,mensagem,executado_em').in('id', ids) as unknown as PromiseLike<Resposta<AndamentoComando[]>>,
      )
      return aberto(r)
    },
    async comandoIgual(p) {
      let q = sb
        .from('comandos')
        .select(COLUNAS_COMANDO)
        .eq('criado_por', p.criado_por)
        .eq('tipo', p.tipo)
        .eq('nome', p.nome)
        .gt('id', p.depoisDoId)
      q = p.projeto === null ? q.is('projeto', null) : q.eq('projeto', p.projeto)
      q = p.item === null ? q.is('item', null) : q.eq('item', p.item)
      const r = await esperar(q.order('id', { ascending: false }).limit(1) as unknown as PromiseLike<Resposta<Comando[]>>)
      return aberto(r)[0] ?? null
    },
  }
}

/** Cria o cliente do Supabase (import dinâmico: o pacote do modo local nunca o carrega). */
export async function abrirCliente(url: string, chavePublica: string): Promise<ClienteNuvem> {
  const { createClient } = await import('@supabase/supabase-js')
  const sb = createClient(url, chavePublica, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  })
  return criarClienteSupabase(sb)
}
