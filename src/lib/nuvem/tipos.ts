/**
 * Tipos do modo nuvem (EPIC 08 · 08.4). `ClienteNuvem` é a fronteira com o Supabase: o app só fala com ela,
 * então os testes e o modo demonstração trocam o Supabase por um cliente falso sem mexer em nenhuma tela.
 */

import type { LinhaDono } from '../donos.ts'
import type { CamposProcesso, LinhaFeito, LinhaProcesso } from '../processos.ts'

export interface Pessoa {
  id: string
  nome: string
  apelidos: string[]
}

export interface SessaoNuvem {
  userId: string
  email: string | null
}

export interface MetaSnapshot {
  chave: string
  atualizado_em: string
}

export interface LinhaSnapshot extends MetaSnapshot {
  dados: unknown
}

export interface Batimento {
  visto_em: string
  daemon: 'solto' | 'pausado'
  versao: string | null
}

/** Uma linha da tabela `links` (08.2): o endereço permanente. `item === ''` = link de PROJETO (do hub-data; `nome` é o id do link). */
export interface LinhaLink {
  projeto: string
  item: string
  nome: string
  url: string
  /** só nos links de projeto: o título que o snapshot mostra, para conferir que o endereço é deste link */
  rotulo: string | null
}

/** O que o site pede: os links de UM projeto (os de item) ou os links dos projetos do hub-data. */
export type EscopoLinks = { projeto: string } | { hub: true }

export type TipoComando = 'acao' | 'hub' | 'abrir_link'
export type StatusComando = 'pendente' | 'executando' | 'feito' | 'erro'

/** O que o site manda: SÓ estas colunas (o resto o banco preenche). `criado_por` entra na hora de inserir. */
export interface NovoComando {
  tipo: TipoComando
  nome: string
  projeto: string | null
  item: string | null
  args: Record<string, unknown>
}

export interface Comando extends NovoComando {
  id: number
  criado_por: string
  criado_em: string
  status: StatusComando
  mensagem: string | null
  executado_em: string | null
}

export type AndamentoComando = Pick<Comando, 'id' | 'status' | 'mensagem' | 'executado_em'>

export type CodigoErroNuvem = 'rede' | 'sessao' | 'permissao' | 'credenciais' | 'limite' | 'outro'

/**
 * Erro vindo do Supabase, já traduzido. `definitivo` = o servidor RESPONDEU que não fez (dá para tentar de
 * novo sem risco); `false` = a resposta se perdeu na rede (pode ter feito: confira antes de repetir).
 */
export class ErroNuvem extends Error {
  codigo: CodigoErroNuvem
  definitivo: boolean
  constructor(codigo: CodigoErroNuvem, mensagem: string, definitivo = true) {
    super(mensagem)
    this.name = 'ErroNuvem'
    this.codigo = codigo
    this.definitivo = definitivo
  }
}

export interface ClienteNuvem {
  sessao(): Promise<SessaoNuvem | null>
  /** Avisa quando a sessão aparece, renova ou some (sair, vencer). Devolve a função que desliga o aviso. */
  aoMudarSessao(cb: (sessao: SessaoNuvem | null, evento: string) => void): () => void
  entrar(email: string, senha: string): Promise<void>
  sair(): Promise<void>
  /** `pessoas` (RLS: só devolve linhas para quem está em `pessoas`). */
  pessoas(): Promise<Pessoa[]>
  /** Só `chave` e `atualizado_em`: a consulta barata do ciclo de 20 s. */
  metaSnapshot(chaves: string[]): Promise<MetaSnapshot[]>
  lerSnapshot(chaves: string[]): Promise<LinhaSnapshot[]>
  batimento(): Promise<Batimento | null>
  /** `links` (RLS: só a pessoa liberada lê; ninguém escreve pelo site). */
  lerLinks(escopo: EscopoLinks): Promise<LinhaLink[]>
  /** `donos` (09.1): a troca de dono por etapa, todas as linhas (RLS: só a pessoa liberada lê). Sem linha = o padrão do registro. */
  lerDonos(): Promise<LinhaDono[]>
  /**
   * Troca o dono de etapas (upsert de TODAS as linhas num único pedido: ou grava todas ou nenhuma). Manda SÓ projeto, etapa,
   * dono, quem, prazo_dias e responsavel — quem e quando o banco carimba. Falha se alguma linha não foi gravada.
   */
  gravarDonos(linhas: Pick<LinhaDono, 'projeto' | 'etapa' | 'dono' | 'quem' | 'prazo_dias' | 'responsavel'>[]): Promise<void>
  /** «Voltar ao padrão»: apaga a linha da etapa nos projetos dados (quem não tinha linha é ignorado). */
  apagarDonos(projetos: string[], etapa: string): Promise<void>
  /** `processos` (09.5): a lista da empresa, todas as linhas (RLS: só a pessoa liberada lê). Lê página a página. */
  lerProcessos(): Promise<LinhaProcesso[]>
  /** `processo_feitos` (09.5): todos os «feitos» de todos os períodos (avulsa feita há muito tempo continua feita). Lê página a página. */
  lerFeitos(): Promise<LinhaFeito[]>
  /** Cria um processo (o `id`, quem e quando são do banco). Falha com a frase certa se o nome já existe na área. */
  criarProcesso(c: CamposProcesso): Promise<void>
  /**
   * Muda colunas de um processo (editar, pausar = `ativo`, «parou» = `parou_em`). Falha se nenhuma linha foi gravada. A hora do
   * `parou_em` é do banco: a tela só manda «agora» (ou null para «voltou a rodar»).
   */
  mudarProcesso(id: string, c: Partial<CamposProcesso> & { parou_em?: string | null }): Promise<void>
  /** Apaga um processo SEM histórico (com «feitos» o banco recusa: pausa-se). */
  apagarProcesso(id: string): Promise<void>
  /** Marca o «feito» de um período (upsert; o banco carimba quem e quando). */
  marcarFeito(f: { processo_id: string; periodo: string; nota: string | null }): Promise<void>
  /** Desmarca (apaga a linha do período). */
  desmarcarFeito(processoId: string, periodo: string): Promise<void>
  /** Insere SÓ {criado_por, tipo, nome, projeto, item, args} e devolve o `id`. */
  inserirComando(c: NovoComando & { criado_por: string }): Promise<number>
  /** Pedidos criados desde `desdeISO` (carga inicial; o mais novo primeiro, no máximo `limite`). */
  comandosRecentes(desdeISO: string, limite: number): Promise<Comando[]>
  /** Aprovações guardadas (pendentes ou em execução) de QUALQUER idade — não vencem em 24 h (08.3, decisão de projeto). */
  comandosDuraveisAbertos(): Promise<Comando[]>
  comandosNovos(depoisDoId: number): Promise<Comando[]>
  comandosPorId(ids: number[]): Promise<AndamentoComando[]>
  /** Procura um pedido igual feito por `criado_por` depois de `depoisDoId` (para não duplicar se a resposta se perdeu). */
  comandoIgual(p: { criado_por: string; tipo: string; nome: string; projeto: string | null; item: string | null; depoisDoId: number }): Promise<Comando | null>
}
