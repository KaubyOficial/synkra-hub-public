import { type PessoaChave } from './pessoa.ts'
/**
 * Cliente da API do autopilot (Épico 03, FastAPI na 5296, proxy `/autopilot` do Vite).
 *
 * Senha (quando o `.env` do hub tem SYNKRA_TOKEN): a leitura vai pelo cookie HttpOnly que o
 * `POST /autopilot/token` grava (o `EventSource` não manda cabeçalho); a escrita manda o cabeçalho
 * `X-Synkra-Token`, com a senha guardada neste navegador (localStorage).
 */

import { MODO_NUVEM } from './modo.ts'
import type { Dono } from './pessoa.ts'

export type Ator = 'humano' | 'ia' | 'codigo' | 'terceiro'

export interface ApGate {
  instrucao: string
  botoes: string[]
  links: string[]
}

export interface ApParada {
  origem?: string
  erro?: string
  quando?: string
  acao?: string
  rc?: number | null
  tem_log?: boolean
  [k: string]: unknown
}

export interface ApJobVivo {
  id: number
  acao: string
  tipo: string
  desde?: string
  pid?: number
}

export interface ApItem {
  projeto: string
  item: string
  tipo: string
  codigo: string
  etapa: string
  rotulo: string
  ator: Ator | null
  sub_loop: string
  agentes: string[]
  fim: boolean
  dele: boolean
  gate: ApGate | null
  links: string[]
  desde: string | null
  avisos: string[]
  parada: ApParada | null
  detalhe: { titulo?: string; linha?: number; job?: ApJobVivo; [k: string]: unknown }
  /** Épico 05: etapa `terceiro` — o que se espera e de quem (a sócia, o narrador) */
  espera?: string
  quem?: string
  /** nota da etapa ("roda na sessão com você") */
  nota?: string
  /** espera outra PESSOA (não ele, não a máquina): aparece no inbox, não conta em "esperando você" */
  de_terceiro?: boolean
  /** 06.1 (R3-2): numa parada, o próximo passo em português */
  o_que_fazer?: string | null
  /** 06.1 (R3-1): etapa de IA/código que ninguém roda (projeto em «só observar» / fora da prova) — o porquê */
  sem_dono?: string | null
  /** 06.1 (R3-4): os links que abrem de verdade (os outros são arquivo do PC: veja na página do item) */
  links_abriveis?: string[]
  /** 06.1 (R3-3): links que só abrem no PC (não escutam na rede de casa) */
  links_so_pc?: string[]
  /** 08.5/08.2: links que a nuvem não guarda (painel local, caminho do PC, rede interna, segredo): «só no PC» */
  links_so_pc_online?: string[]
  /** 08.2: links que são planilha do Google. Abrem só pela tabela `links` (o `abrir_link` as recusa): sem linha = «ainda não enviado» */
  links_planilha?: string[]
  /** 08.5: de quem o item espera — `dono_do_item` no PC (`autopilot/pessoas.py`). Ausente = PC antigo. */
  dono?: Dono
  /** 09.3: o terceiro passou do prazo — este item é «Cobrar <quem>» na lista do `responsavel` (some quando o item anda) */
  cobranca?: { quem: string; dias: number; prazo_dias: number; responsavel: PessoaChaveAp } | null
  /** 09.3: a etapa está em «automático» e PAROU: pendência do `responsavel`, com o motivo */
  auto_parou?: { motivo: string; responsavel: PessoaChaveAp } | null
  /** 08.3: só em «Otimizar a escrita final», online: a impressão do Doc do roteiro (sem URL), que a aprovação leva de prova. `null` = o PC não achou o Doc. */
  prova_escrita?: unknown
  /** 06.1 (R3-6): o pedido dele que espera o autopilot (com o motivo da espera) */
  pedido_aberto?: { id: number; acao: string; criado?: string | null; motivo: string } | null
  /** 06.1 (R3-7): botões que retomam uma sessão do /roteiro que o autopilot não tem */
  botoes_sem_sessao?: string[]
}

export interface ApDaemon {
  vivo: boolean
  ultimo_tick: string | null
  pausado: boolean
  pid?: number | null
  duracao_ms?: number | null
  tick_segundos?: number | null
  pausado_por?: string | null
  pausado_quando?: string | null
  jobs_vivos?: number
  erro?: string | null
  /** épico 09: «donos: última cópia de 14:03, sem rede» — a troca de dono por etapa não pôde ser baixada; null = tudo certo */
  donos_aviso?: string | null
  /** 06.6: memória do daemon (MB) — agora e o pico desde que subiu */
  ram_mb?: { ws?: number | null; pico_ws?: number | null; privada?: number | null } | null
}

export interface ApHealth {
  ok: boolean
  versao: string
  token: boolean
  autenticado: boolean
  daemon: ApDaemon
}

export interface ApContagens {
  total: number
  humano: number
  ia: number
  codigo: number
  terceiro: number
  parados: number
  fim: number
  /** 06.1 (R3-1): IA/código que ninguém roda */
  sem_dono?: number
  /** 06.1 (R2-08): a fonte está fora e não há leitura anterior — etapa desconhecida */
  desconhecido?: number
}

export interface ApProjeto {
  id: string
  tipo: string
  slug: string | null
  modo: 'autonomo' | 'observar' | 'pausado'
  inativo: string | null
  /** Épico 05 · 05.5: projeto pausado — por quê e o doc de retomada */
  nota?: string | null
  doc_retomada?: string | null
  erro: string | null
  avisos: string[]
  contagens: ApContagens
  rodando: { item: string; acao: string; tipo: string; etapa: string }[]
  mais_antigo_dele: string | null
  /** 06.1 (R2-02): a hora da última leitura boa (com a sonda caída, os itens são dela) */
  dados_de?: string | null
  /** Épico 10 · 10.3: o aviso de ritmo do canal (o que falta publicar não cabe nos dias que restam). NÃO é pendência: fica
   *  fora de toda contagem. Ausente/`null` = sem aviso (ou PC antigo) */
  ritmo?: ApRitmo[] | null
}

/** Uma frase de aviso de ritmo, de um canal da meta (a Omega traz até 4: DE, IT, FR, NL). */
export interface ApRitmo {
  canal: string
  texto: string
}

export interface ApEstado {
  versao: number
  gerado_em: string
  daemon: ApDaemon
  projetos: ApProjeto[]
}

export interface ApInboxGrupo {
  projeto: string
  tipo: string
  modo: string
  total: number
  /** Épico 05: itens esperando outra pessoa (fora do `total`) */
  terceiros?: number
  /** 06.1 (R3-1) */
  sem_dono?: number
  /** 08.5: quantos esperam cada pessoa neste projeto */
  por_dono?: Record<string, number>
  /** 06.1 (R2-02): a leitura deste projeto falhou — o que está aqui é da última leitura boa (`dados_de`) */
  erro?: string | null
  dados_de?: string | null
  etapas: {
    etapa: string
    rotulo: string
    itens: ApItem[]
    terceiro?: boolean
    quem?: string | null
    sem_dono?: boolean
  }[]
}

/** as pessoas que recebem pendência (a chave do PC) */
export type PessoaChaveAp = PessoaChave

/** 09.3: um item que está na mão de um terceiro (a lista «Com terceiros») */
export interface ApComTerceiro {
  projeto: string
  item: string
  etapa: string
  rotulo: string
  titulo: string
  quem: string | null
  desde: string | null
  /** dias inteiros na etapa (relógio de Brasília, contados pelo PC); null = sem data de entrada */
  dias: number | null
  /** null = sem cobrança */
  prazo_dias: number | null
  vencido: boolean
  responsavel: PessoaChaveAp
  /** 09.5: o que está com terceiros e NÃO é um item da produção: um processo da empresa (o site monta, nada vem do PC) */
  processo?: { nome: string; area: string; frase: string }
}

export interface ApInbox {
  total: number
  /** 09.3: o que está com terceiros, fora da conta de Alex e Sam (os mais atrasados primeiro) */
  com_terceiros?: ApComTerceiro[]
  terceiros?: number
  sem_dono?: number
  /** 08.5: quantos esperam cada pessoa (a «Empresa» = a soma dos três) */
  por_dono?: Record<string, number>
  /** projetos cuja leitura falhou (o inbox deles pode estar velho ou vazio) */
  com_erro?: string[]
  gerado_em: string
  grupos: ApInboxGrupo[]
}

export interface ApArquivo {
  nome: string
  rotulo: string
  tipo: 'link' | 'arquivo'
  abrir?: string
  caminho?: string
  ver?: string
}

export interface ApJob {
  id: number
  acao: string
  tipo: string
  etapa: string | null
  inicio: string | null
  fim: string | null
  rc: number | null
  verificado: string | null
  motivo: string | null
  vivo: boolean
  tem_log: boolean
  custo_usd_equivalente: number | null
  por_pedido: number | null
}

export interface ApItemDetalhe {
  item: ApItem
  historico: { de: string | null; para: string; quando: string; por: string; item?: string }[]
  jobs: ApJob[]
  arquivos: ApArquivo[]
  marcas: Record<string, string>
  etapas: { id: string; rotulo: string; ator: Ator | null; ramo?: string }[]
}

export interface ApLog {
  texto: string
  proximo: number
  tamanho: number
  vivo: boolean
  cortado?: boolean
  so_tail?: boolean
}

export interface ApAgente {
  nome: string
  tipo: 'agente' | 'motor' | 'outro'
  projetos: string[]
  etapas: string[]
  estado: 'parado' | 'rodando' | 'parada'
  rodando: { projeto: string; item: string; etapa: string; desde: string; acao: string }[]
  paradas: { projeto: string; item: string; etapa: string; quando: string }[]
  ultimo_job: {
    id: number
    projeto: string
    item: string
    acao: string
    inicio: string | null
    fim: string | null
    rc: number | null
    custo_usd_equivalente: number | null
  } | null
}

export interface ApSecao {
  grupo: string
  nivel: number
  prioridade: string
  numero: string
  titulo: string
  projeto: string | null
  resumo: string
  itens: string[]
  /** 07.4: só nas tabelas «Se você só fizer 1 coisa» e «Datas que não são negociáveis» — as células de cada linha */
  linhas?: string[][]
}

export interface ApPendenciasProjeto {
  secoes: number
  itens: number
  /** onde mora o detalhe (a tabela "Projeto | Fonte" do PENDENCIAS.md) */
  fonte: string | null
}

export interface ApPendencias {
  arquivo: string
  mtime: number | null
  secoes: ApSecao[]
  /** Épico 05 · 05.5: id do projeto no grid → contagem (o rodapé do card) */
  por_projeto?: Record<string, ApPendenciasProjeto>
  erro?: string
}

export interface ApConfig {
  modos: Record<string, string>
  tick_segundos: number | null
  pausado: boolean
  senha_ligada: boolean
  modos_validos: string[]
  mudou?: string[]
}

export interface ApBotao {
  campos: string[]
  escopo: boolean
  pesado: boolean
  /** não se desfaz (descartar): pede confirmação e nunca é o botão principal */
  perigoso?: boolean
  depois: string | null
}

export interface ApResposta {
  ok: boolean
  /** Modo nuvem: o pedido ENTROU na fila (ainda não foi feito). A frase de sucesso só vale quando ficar «feito». */
  na_fila?: boolean
  comando_id?: number
  duplicado?: boolean
  pedido_id?: number | null
  depois_pedido?: number | null
  mensagem?: string
  linhas?: string[]
  saida?: string
  erro?: string
  /** o texto técnico da recusa (o `erro` é a frase para ele) */
  tecnico?: string
  motivo?: string | null
}

export interface CamposAcao {
  projeto: string
  item: string
  fala?: string
  titulo?: string
  politica?: string
  url?: string
  escopo?: 'video' | 'canal'
  n?: number
  /** 08.3: só online e só nos 3 botões de aprovação — o que a pessoa viu (ver `src/lib/nuvem/visto.ts`). Nunca vai ao hub local. */
  prova?: unknown
}

/** Épico 04 · 04.1 — o grafo do loop já posicionado em GRADE (coluna x, linha y); o front só desenha. */
export interface ApNo {
  id: string
  rotulo: string
  ator: Ator | null
  agentes: string[]
  x: number
  y: number
  /** "" = loop principal; "short"; "comunidade" */
  ramo: string
  projeto: string
  fim: boolean
  desvio: boolean
  gate: boolean
  /** de quem se espera, nas etapas de `terceiro` ("a sócia"); ausente nas demais */
  quem?: string | null
  /** 08.5: de quem é a etapa (a mesma regra do inbox); o mapa o escreve por extenso */
  dono?: Dono
  /** 09.1: há uma linha em `donos` (nuvem) que vale para esta etapa */
  trocado?: boolean
  /** 09.1: a etapa tem o que disparar (`acao` ou `auto_botao` no registro): «Automático» existe aqui. PC antigo: ausente = não */
  pode_auto?: boolean
  /** 09.2 (só no site, posto por `sobreporDonos`): «trocado por Sam em 02/12 14:03»; ausente = no padrão do registro */
  troca?: string
  /** 09.2/09.3 (só no site): «automático, mas não dispara: projeto em observar» — a etapa está em automático e hoje não dispara */
  aviso_auto?: string
}

export interface ApAresta {
  de: string
  para: string
  tipo: 'principal' | 'ramo' | 'retorno'
}

export interface ApFicha {
  projeto: string
  item: string
  no: string
  tipo: 'video' | 'short' | 'post'
  titulo: string
  desde: string | null
  rodando: boolean
  parada: boolean
  dele: boolean
  /** 08.5: de quem o item espera (o id de uma pessoa | terceiro | maquina) */
  dono?: Dono
  fim: boolean
  agente: string | null
  acao: string | null
}

export interface ApRamo {
  id: string
  rotulo: string
  projeto: string
  modo: string
  ancora: string | null
  y: number
  inativo: string | null
}

export interface ApGrafo {
  projeto: string
  tipo: string
  modo: 'autonomo' | 'observar' | 'pausado'
  slug: string
  nos: ApNo[]
  arestas: ApAresta[]
  ramos: ApRamo[]
  fichas: ApFicha[]
  avisos: string[]
  grade: { x_min: number; x_max: number; y_min: number; y_max: number }
  /** Épico 05 · 05.5: projeto pausado */
  nota?: string | null
  doc_retomada?: string | null
  gerado_em?: string
}

export interface ApMapaProjeto extends ApGrafo {
  contagens: ApContagens
  mais_antigo_dele: string | null
  /** por que o projeto não opera (ex.: comunidade desligada); o card pausado mostra */
  inativo?: string | null
}

const CHAVE_SENHA = 'synkra_token'

export function senhaGuardada(): string {
  try {
    return localStorage.getItem(CHAVE_SENHA) ?? ''
  } catch {
    return ''
  }
}

export function guardarSenha(senha: string) {
  try {
    if (senha) localStorage.setItem(CHAVE_SENHA, senha)
    else localStorage.removeItem(CHAVE_SENHA)
  } catch {
    /* navegador sem storage: a senha vale só nesta aba */
  }
}

export class ApErro extends Error {
  status: number
  corpo: unknown
  constructor(status: number, mensagem: string, corpo?: unknown) {
    super(mensagem)
    this.status = status
    this.corpo = corpo
  }
}

async function req<T>(path: string, init?: RequestInit & { escrita?: boolean }): Promise<T> {
  const headers: Record<string, string> = { ...(init?.headers as Record<string, string>) }
  if (init?.body) headers['Content-Type'] = 'application/json'
  const senha = senhaGuardada()
  if (senha) headers['X-Synkra-Token'] = senha
  const res = await fetch(`/autopilot${path}`, { ...init, headers, credentials: 'same-origin' })
  const texto = await res.text()
  let corpo: unknown = texto
  try {
    corpo = texto ? JSON.parse(texto) : null
  } catch {
    /* texto puro (outline, markdown) */
  }
  if (!res.ok) {
    // `erro` é o corpo de sempre da API; `motivo` é o do placar (arquivo ausente ou inválido: o texto diz o que fazer)
    const campo = corpo && typeof corpo === 'object' ? ('erro' in corpo ? 'erro' : 'motivo' in corpo ? 'motivo' : null) : null
    const erroDaApi = campo ? String((corpo as Record<string, unknown>)[campo]) : ''
    const msg = erroDaApi || `erro ${res.status}`
    throw new ApErro(res.status, msg, corpo)
  }
  return corpo as T
}

const apLocal = {
  health: () => req<ApHealth>('/health'),
  entrar: async (senha: string) => {
    const res = await fetch('/autopilot/token', {
      method: 'POST',
      headers: { 'X-Synkra-Token': senha },
      credentials: 'same-origin',
    })
    if (!res.ok) throw new ApErro(res.status, 'senha errada')
    guardarSenha(senha)
    return true
  },
  estado: () => req<ApEstado>('/estado'),
  inbox: () => req<ApInbox>('/inbox'),
  itensDoProjeto: (p: string) =>
    req<{ projeto: string; modo: string; itens: ApItem[]; contagem: Record<string, number> }>(
      `/projetos/${encodeURIComponent(p)}/itens`,
    ),
  item: (p: string, i: string) => req<ApItemDetalhe>(`/itens/${encodeURIComponent(p)}/${encodeURIComponent(i)}`),
  arquivo: async (caminhoVer: string) => {
    const res = await fetch(caminhoVer, { credentials: 'same-origin' })
    if (!res.ok) throw new ApErro(res.status, `não abri o arquivo (${res.status})`)
    return res.text()
  },
  /** O texto do arquivo JUNTO da prova do que ele mostra (08.3). No hub local não há prova: a aprovação local não usa. */
  arquivoComProva: async (caminhoVer: string): Promise<{ texto: string; prova: unknown }> => {
    const res = await fetch(caminhoVer, { credentials: 'same-origin' })
    if (!res.ok) throw new ApErro(res.status, `não abri o arquivo (${res.status})`)
    return { texto: await res.text(), prova: null }
  },
  log: (p: string, i: string, job: number, desde = 0) =>
    req<ApLog>(`/itens/${encodeURIComponent(p)}/${encodeURIComponent(i)}/log/${job}?desde=${desde}`),
  loop: (p: string) => req<ApGrafo>(`/projetos/${encodeURIComponent(p)}/loop`),
  mapa: () => req<{ gerado_em: string; daemon: ApDaemon; projetos: ApMapaProjeto[] }>('/mapa'),
  agentes: () => req<{ agentes: ApAgente[] }>('/agentes'),
  pendencias: () => req<ApPendencias>('/pendencias'),
  config: () => req<ApConfig>('/config'),
  salvarConfig: (c: { modos?: Record<string, string>; tick_segundos?: number; pausado?: boolean }) =>
    req<ApConfig>('/config', { method: 'PUT', body: JSON.stringify(c) }),
  botoes: () => req<{ botoes: Record<string, ApBotao> }>('/botoes'),
  acao: (nome: string, campos: CamposAcao) => {
    const { prova: _prova, ...corpo } = campos // a prova é só da nuvem: a API local nunca a recebe
    void _prova
    return req<ApResposta>(`/acoes/${encodeURIComponent(nome)}`, { method: 'POST', body: JSON.stringify(corpo) })
  },
}

/** O que `GET /autopilot/donos` devolve (hub local): a cópia da tabela `donos` e quem é quem em `pessoas`. */
export interface ApDonos {
  linhas: unknown[]
  pessoas: { id: string; nome: string }[]
  quando: string | null
  aviso: string
}

/**
 * Épico 09 · 09.2 — a troca de dono por etapa no HUB LOCAL: o PC lê a cópia da tabela `donos` e GRAVA na nuvem (o hub local
 * não tem login). Só existe no modo local; no modo nuvem o site fala com o Supabase direto (`src/lib/nuvem/donosDados.ts`).
 */
export const donosLocalApi = {
  ler: () => req<ApDonos>('/donos'),
  gravar: (corpo: { projetos: string[]; etapa: string; dono: string; quem: string | null; prazo_dias: number | null; responsavel: string }) =>
    req<{ ok: boolean; gravadas: number }>('/donos', { method: 'PUT', body: JSON.stringify(corpo) }),
  voltarAoPadrao: (projetos: string[], etapa: string) =>
    req<{ ok: boolean }>('/donos/padrao', { method: 'POST', body: JSON.stringify({ projetos, etapa }) }),
}

/**
 * Modo nuvem: as MESMAS funções, lendo do `snapshot` e escrevendo em `comandos` (src/lib/nuvem/fonte.ts).
 * Import dinâmico: o pacote do modo local não leva nada disso (nem o Supabase). Em modo nuvem nenhuma
 * destas funções faz `fetch` para /autopilot.
 */
function viaNuvem(): typeof apLocal {
  const chamar = (nome: string) => (...args: unknown[]) =>
    import('./nuvem/fonte.ts').then((m) => (m.apNuvem as unknown as Record<string, (...a: unknown[]) => unknown>)[nome](...args))
  return Object.fromEntries(Object.keys(apLocal).map((k) => [k, chamar(k)])) as unknown as typeof apLocal
}

export const ap: typeof apLocal = MODO_NUVEM ? viaNuvem() : apLocal

/** Rótulo de cada botão do registro (o nome técnico fica no `title`). */
export const ROTULO_BOTAO: Record<string, string> = {
  aprovar: 'Aprovar',
  feito: 'Feito',
  aprovar_outline: 'Aprovar outline',
  aprovar_outline_com_problemas: 'Aprovar com problemas',
  ajustes: 'Responder / pedir mudança',
  decisao: 'Decisão',
  decisao_politica: 'Decisão de política',
  aceitar_material: 'Seguir com este material',
  pesquisar_mais: 'Pesquisar mais',
  trocar_titulo: 'Trocar o título',
  descartar_short: 'Descartar este short',
  escrita_final_ok: 'Escrita final OK',
  lancar_montagem: 'Lançar a montagem',
  ok_short: 'OK do short',
  marcar_publicado: 'Marcar publicado',
  alerta_visto: 'Vi',
  relancar: 'Relançar',
}

export const ROTULO_CAMPO: Record<string, string> = {
  fala: 'Sua resposta',
  titulo: 'Título novo',
  politica: 'Política (chave=valor)',
  url: 'Link do vídeo (https://…)',
}

/** 06.1 (R3-8): o que ele lê quando o botão deu certo (em vez de «✅ nome projeto item (marca …)»). */
export const FRASE_OK: Record<string, string> = {
  aprovar: 'Pronto: aprovado — o item segue na próxima leitura.',
  feito: 'Pronto: marcado como feito.',
  aprovar_outline: 'Pronto: outline aprovado — a escrita começa no próximo ciclo com vaga.',
  aprovar_outline_com_problemas: 'Pronto: outline aprovado com os problemas aceitos — a escrita começa no próximo ciclo.',
  ajustes: 'Pronto: sua resposta foi guardada — o roteiro continua com ela no próximo ciclo com vaga.',
  decisao: 'Pronto: decisão guardada para este vídeo.',
  decisao_politica: 'Pronto: decisão de política guardada para este vídeo.',
  aceitar_material: 'Pronto: a pesquisa segue assim — o outline vem no próximo ciclo.',
  pesquisar_mais: 'Pronto: pedido de mais pesquisa guardado — roda no próximo ciclo com vaga.',
  trocar_titulo: 'Pronto: título trocado.',
  descartar_short: 'Pronto: short descartado — ele sai da lista.',
  escrita_final_ok: 'Pronto: escrita final marcada — a narração começa no próximo ciclo (sai da lista em até 1 min).',
  lancar_montagem: 'Pronto: a montagem foi lançada no painel.',
  ok_short: 'OK do short na fila do painel — a narração e a montagem rodam lá; o short só fica pronto quando ele terminar (se falhar, o aviso aparece no item).',
  marcar_publicado: 'Pronto: link do vídeo guardado. Falta marcar SIM na col H (UPLOAD) da planilha — é ela que diz que está no ar.',
  alerta_visto: 'Pronto: marcado como visto.',
  relancar: 'Pronto: a parada foi fechada — o item volta a rodar no próximo ciclo.',
}

/** A tela foi aberta pela rede de casa (notebook, celular), não no próprio PC. */
export function naRedeDeCasa(hostname = typeof window !== 'undefined' ? window.location.hostname : 'localhost') {
  return !['localhost', '127.0.0.1', '::1', '[::1]', ''].includes(hostname.toLowerCase())
}

/** «terceiro — a sócia»: o ator e, quando o mapa sabe, DE QUEM é a etapa (07.7). */
export function quemFaz(ator: string | null, quem?: string | null): string {
  const a = ator ? ROTULO_ATOR[ator] ?? ator : 'fim'
  return quem ? `${a} — ${quem}` : a
}

export const ROTULO_ATOR: Record<string, string> = {
  // online o «você» não é sempre o Alex (08.5): o ator humano é «pessoa»; quem é vem do dono, escrito por extenso
  humano: MODO_NUVEM ? 'pessoa' : 'você',
  ia: 'IA',
  codigo: 'código',
  terceiro: 'terceiro',
}

/** "há 3 d" / "há 2 h" / "há 5 min" + se passou de 48 h (vermelho na tela). */
export function desde(iso: string | null | undefined, agora = Date.now()): { texto: string; velho: boolean; hora: string } {
  if (!iso) return { texto: '', velho: false, hora: '' }
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return { texto: '', velho: false, hora: '' }
  const min = Math.max(0, Math.round((agora - t) / 60000))
  const texto = min < 60 ? `há ${min} min` : min < 60 * 48 ? `há ${Math.round(min / 60)} h` : `há ${Math.round(min / 1440)} d`
  const d = new Date(t)
  const hora = d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
  return { texto, velho: min > 48 * 60, hora }
}

/** O ator que vale AGORA: com job vivo do autopilot, é o do job (a máquina ainda trabalha). */
export function atorAgora(it: Pick<ApItem, 'ator' | 'parada' | 'detalhe'>): Ator | null {
  if (it.detalhe?.job && !it.parada) return (it.detalhe.job.tipo as Ator) ?? it.ator
  return it.ator
}
