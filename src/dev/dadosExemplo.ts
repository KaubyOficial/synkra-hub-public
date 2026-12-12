import type {
  ApAgente,
  ApConfig,
  ApContagens,
  ApEstado,
  ApGrafo,
  ApInbox,
  ApInboxGrupo,
  ApItem,
  ApItemDetalhe,
  ApPendencias,
  ApProjeto,
} from '../lib/autopilot.ts'
import { DADOS_VAZIOS } from '../lib/dadosVazios.ts'
import type { HubData, HubProject, HubTask } from '../lib/types.ts'
import grafoGold from '../test/grafo-alpha.json'
import grafoTravel from '../test/grafo-gamma.json'
import { BOTOES, mapaGlobal } from '../test/autopilotFixtures.ts'
import type { Dono } from '../lib/pessoa.ts'
import type { LinhaLink } from '../lib/nuvem/tipos.ts'

/**
 * Dados de EXEMPLO do modo nuvem (demonstração e testes): o mesmo formato que o PC sobe na tabela `snapshot`
 * (docs/nuvem/08-respostas.md), com nomes de projetos e vídeos que parecem os de verdade. Nada daqui vem da
 * memória do Alex e nada daqui entra no pacote do site (só `npm run dev:nuvem` e os testes importam este arquivo).
 */

export const PESSOA_B = { id: '00000000-0000-4000-8000-0000000000a1', nome: 'Sam', apelidos: ['a sócia'] }
export const PESSOA_A = { id: '00000000-0000-4000-8000-0000000000a2', nome: 'Alex', apelidos: [] }
export const SENHA_EXEMPLO = 'senha-certa-123'

const iso = (agora: number, minutosAtras: number) => new Date(agora - minutosAtras * 60_000).toISOString()

function item(agora: number, over: Partial<ApItem>): ApItem {
  return {
    projeto: 'beta',
    item: 'J.011',
    tipo: 'video',
    codigo: '',
    etapa: 'roteiro.aprovar',
    rotulo: 'Aprovar o outline',
    ator: 'humano',
    sub_loop: '',
    agentes: [],
    fim: false,
    dele: true,
    gate: null,
    links: [],
    desde: iso(agora, 180),
    avisos: [],
    parada: null,
    detalhe: {},
    dono: 'person_a',
    ...over,
  }
}

/** Um item que espera outra pessoa (a sócia, um terceiro): `de_terceiro`, com o `espera` do registro. */
function itemDeOutro(agora: number, dono: Dono, over: Partial<ApItem>): ApItem {
  return item(agora, { ator: 'terceiro', dele: false, de_terceiro: true, dono, gate: null, links: [], ...over })
}

/** O mapa de exemplo com o dono de cada etapa e de cada ficha (o que o PC manda desde a 08.5). */
function comDono(g: ApGrafo): ApGrafo {
  const donoDaEtapa = (ator: ApGrafo['nos'][number]['ator'], quem?: string | null, fim?: boolean): Dono =>
    fim || !ator ? 'maquina' : ator === 'humano' ? 'person_a' : ator === 'terceiro' && quem ? (/sócia/.test(quem) ? 'person_b' : 'terceiro') : 'maquina'
  // (os mapas de exemplo são de antes da 07.7: no registro de hoje o SIM/NÃO e o «colar no Studio» da Comunidade são da sócia)
  const daSocia = (id: string) => id === 'comunidade.gate' || id === 'comunidade.colar'
  const nos = g.nos
    .map((n) => (daSocia(n.id) ? { ...n, ator: 'terceiro' as const, quem: 'a sócia' } : n))
    // 09.1: `trocado` (a tabela `donos` está vazia) e `pode_auto` (etapa de IA/código tem ação no registro; o gate humano não)
    .map((n) => ({ ...n, dono: donoDaEtapa(n.ator, n.quem, n.fim), trocado: false, pode_auto: n.ator === 'ia' || n.ator === 'codigo' }))
  const porNo = new Map(nos.map((n) => [n.id, n.dono as Dono]))
  return { ...g, nos, fichas: g.fichas.map((f) => ({ ...f, dono: f.dele ? ('person_a' as Dono) : f.parada ? ('person_a' as Dono) : f.fim ? ('maquina' as Dono) : (porNo.get(f.no) ?? 'maquina') })) }
}

function contagens(p: Partial<ApContagens>): ApContagens {
  return { total: 0, humano: 0, ia: 0, codigo: 0, terceiro: 0, parados: 0, fim: 0, ...p }
}

function hubProjeto(over: Partial<HubProject> & { id: string; name: string }, tarefas: [string, HubTask['status'], string?][]): HubProject {
  const tasks: HubTask[] = tarefas.map(([title, status, due], i) => ({
    id: `${over.id}:task:${i}`,
    title,
    status,
    due,
    projectId: over.id,
    projectName: over.name,
  }))
  const feitas = tasks.filter((t) => t.status === 'done').length
  return {
    file: `${over.id}.md`,
    description: '',
    status: 'active',
    progress: tasks.length ? Math.round((feitas / tasks.length) * 100) : 0,
    progressMode: 'auto',
    tags: [],
    links: [],
    tasks,
    hasHubBlock: true,
    lastTouched: Date.now(),
    warnings: [],
    filhos: [],
    ...over,
  }
}

function dadosDoHub(agora: number): HubData {
  const link = (projectId: string, projectName: string, i: number, label: string, type: HubProject['links'][number]['type']) => ({
    id: `${projectId}:link:${i}`,
    label,
    url: '', // o snapshot nunca leva URL: o endereço vem da tabela `links` (08-respostas.md §4; ver LINKS_EXEMPLO)
    type,
    projectId,
    projectName,
  })
  const projetos: HubProject[] = [
    hubProjeto(
      {
        id: 'proj_beta',
        name: 'Projeto Beta — país em 40 fatos',
        description: 'Contagem de fatos sobre um país, com mapas animados.',
        tags: ['projeto', 'exemplo'],
        tipo: 'negocio',
      },
      [
        ['Aprovar o outline do vídeo dos rios', 'doing', '2026-12-04'],
        ['Conferir os números da população por estado', 'todo', '2026-12-09'],
        ['Escolher a imagem da comunidade', 'done'],
      ],
    ),
    hubProjeto(
      {
        id: 'proj_alpha',
        name: 'Projeto Alfa',
        description: 'Análise de um mercado, em um idioma.',
        tags: ['projeto', 'exemplo'],
        tipo: 'negocio',
      },
      [
        ['Escrever o título do próximo vídeo', 'todo', '2026-12-02'],
        ['Revisar a descrição do vídeo de novembro', 'blocked'],
      ],
    ),
    hubProjeto(
      {
        id: 'proj_gamma',
        name: 'Projeto Gama — Cycling in…',
        description: 'Documentários de país.',
        tags: ['projeto', 'exemplo'],
        tipo: 'negocio',
      },
      [
        ['Lapidar o roteiro do país X no Doc', 'doing', '2026-12-03'],
        ['Subir o áudio da narração', 'todo'],
        ['Postar na aba Comunidade', 'done'],
      ],
    ),
    hubProjeto(
      {
        id: 'omega',
        name: 'Omega',
        description: 'Projeto em vários idiomas, com material de apoio.',
        tags: ['projeto', 'exemplo'],
        tipo: 'negocio',
      },
      [
        ['Gravar a narração do capítulo 4', 'todo', '2026-11-20'],
        ['Revisar a tradução em italiano', 'doing'],
        ['Fechar a capa do e-book', 'done'],
      ],
    ),
  ]
  projetos[0].links = [link('proj_beta', projetos[0].name, 0, 'Planilha de roteiros', 'sheet'), link('proj_beta', projetos[0].name, 1, 'Pasta de mapas', 'drive')]
  projetos[2].links = [link('proj_gamma', projetos[2].name, 0, 'Roteiro do país X', 'doc')]
  return {
    ...DADOS_VAZIOS,
    generatedAt: iso(agora, 2),
    sourceMtime: agora - 3 * 60_000,
    projects: projetos,
    reminders: [],
  }
}

/**
 * As linhas da tabela `links` do exemplo (os endereços PERMANENTES; o resto da demonstração é o `snapshot`, sem URL nenhuma).
 * De propósito sem linha: o Doc do roteiro do J.011 e o Studio (testam o pedido ao PC), a planilha do O.002/O.005 e a
 * «Pasta de mapas» (testam «ainda não enviado» e «link indisponível online»). Endereços de EXEMPLO.
 */
export const LINKS_EXEMPLO: LinhaLink[] = [
  { projeto: 'beta', item: 'J.011', nome: 'planilha', url: 'https://docs.google.com/spreadsheets/d/EXEMPLO-PLANILHA-MAPAS/edit#gid=0', rotulo: null },
  { projeto: 'gamma', item: 'H.009', nome: 'doc_roteiro', url: 'https://docs.google.com/document/d/exemplo-roteiro-pais-x/edit', rotulo: null },
  { projeto: 'alpha-comunidade', item: 'K-P-0012', nome: 'aba_comunidade', url: 'https://docs.google.com/spreadsheets/d/EXEMPLO-COMUNIDADE-ALPHA/edit#gid=7', rotulo: null },
  { projeto: 'omega', item: 'O.003', nome: 'planilha', url: 'https://docs.google.com/spreadsheets/d/EXEMPLO-OMEGA/edit#gid=0', rotulo: null },
  { projeto: 'proj_beta', item: '', nome: 'proj_beta:link:0', url: 'https://docs.google.com/spreadsheets/d/EXEMPLO-PLANILHA-ROTEIROS/edit', rotulo: 'Planilha de roteiros' },
  { projeto: 'proj_gamma', item: '', nome: 'proj_gamma:link:0', url: 'https://docs.google.com/document/d/exemplo-roteiro-do-pais-x/edit', rotulo: 'Roteiro do país X' },
]

/** O que cada chave do `snapshot` guarda (o mesmo JSON que a API do autopilot devolve; horas como o PC as sobe). */
export function dadosExemplo(agora = Date.now()): Record<string, unknown> {
  const alpha = grafoGold as unknown as ApGrafo
  const gamma = grafoTravel as unknown as ApGrafo
  const tick = iso(agora, 0.5)

  const bMapas = item(agora, {
    item: 'J.011',
    detalhe: { titulo: 'Os 10 rios mais longos do país', linha: 14 },
    gate: { instrucao: 'Leia o outline e aprove ou peça mudança', botoes: ['aprovar_outline', 'ajustes'], links: ['outline', 'planilha'] },
    links: ['outline', 'planilha', 'painel'],
    links_abriveis: ['planilha', 'painel'],
    links_so_pc_online: ['painel'],
    links_planilha: ['planilha'],
    desde: iso(agora, 190),
  })
  const bMapasParado = item(agora, {
    item: 'J.004',
    etapa: 'roteiro.escrita',
    rotulo: 'Escrita + gate + Doc',
    ator: 'ia',
    detalhe: { titulo: 'Por que o país tem tantos castelos', linha: 7 },
    parada: { origem: 'autopilot', erro: 'terminou sem avançar — ler o log', tem_log: true },
    o_que_fazer: 'Toque em «Relançar» para o autopilot tentar de novo.',
    desde: iso(agora, 300),
  })
  const bViagens = item(agora, {
    projeto: 'gamma',
    item: 'H.009',
    etapa: 'roteiro.otimizar',
    rotulo: 'Otimizar a escrita final',
    detalhe: { titulo: 'Cycling in country X: cost per month', linha: 21 },
    gate: { instrucao: 'Lapide o roteiro no Doc e marque quando terminar', botoes: ['escrita_final_ok'], links: ['doc_roteiro'] },
    links: ['doc_roteiro'],
    links_abriveis: ['doc_roteiro'],
    // 08.3: a impressão do Doc que o PC publica (de exemplo: 32 hex, sem endereço nem id)
    prova_escrita: { v: 1, etapa: 'roteiro.otimizar', doc: 'd0c0d0c0d0c0d0c0d0c0d0c0d0c0d0c0' },
    desde: iso(agora, 75),
  })
  const posts = itemDeOutro(agora, 'person_b', {
    projeto: 'alpha-comunidade',
    item: 'K-P-0012',
    tipo: 'post',
    etapa: 'comunidade.gate',
    rotulo: 'SIM / NÃO no post',
    quem: 'a sócia',
    espera: 'a sócia escrever SIM ou NÃO no post',
    gate: { instrucao: 'Escreva SIM ou NÃO na col J (DECISÃO) da linha 4 da aba COMUNIDADE', botoes: [], links: ['aba_comunidade', 'studio'] },
    links: ['aba_comunidade', 'studio'],
    links_abriveis: ['aba_comunidade', 'studio'],
    links_planilha: ['aba_comunidade'],
    // o texto do post nunca sobe: a linha traz só o código (e a data); o texto se lê pelo botão da planilha
    detalhe: { linha: 4, tipo_post: 'enquete', previa_pt: 'post K-P-0012' },
    desde: iso(agora, 60 * 20),
  })
  const narracaoAl = itemDeOutro(agora, 'person_b', {
    projeto: 'omega',
    item: 'O.002',
    etapa: 'gravacao_de',
    rotulo: 'Narração principal',
    quem: 'o locutor (freelancer) e a sócia',
    espera: 'o locutor gravar a narração; a sócia cortar em 3 partes e subir no Drive (OA002L1–3)',
    links: ['planilha'],
    links_abriveis: ['planilha'],
    links_planilha: ['planilha'],
    detalhe: { titulo: 'Bike Reset: what now' },
    desde: iso(agora, 60 * 40),
  })
  const edicao = itemDeOutro(agora, 'person_b', {
    projeto: 'omega',
    item: 'O.003',
    etapa: 'edicao',
    rotulo: 'Edição (3 partes + disclaimer)',
    quem: 'a sócia',
    espera: 'a sócia juntar as 3 partes, pôr o disclaimer e marcar a col G (EDIÇÃO) = SIM',
    links: ['planilha'],
    links_abriveis: ['planilha'],
    links_planilha: ['planilha'],
    detalhe: { titulo: 'Bike Plan 2027: what stays' },
    desde: iso(agora, 60 * 26),
  })
  const editor = itemDeOutro(agora, 'terceiro', {
    projeto: 'omega',
    item: 'O.005',
    etapa: 'ferramenta',
    rotulo: 'Ferramenta (principal)',
    quem: 'o editor contratado',
    espera: 'o editor entregar o Ferramenta e marcar a col F (IMAGENS) = SIM',
    links: ['planilha'],
    links_abriveis: ['planilha'],
    links_planilha: ['planilha'],
    detalhe: { titulo: 'Tire Pressure: the truth' },
    desde: iso(agora, 60 * 5),
  })
  const bAlfa = item(agora, {
    projeto: 'alpha',
    item: 'K.proximo',
    tipo: 'proximo',
    etapa: 'titulo',
    rotulo: 'Falta título',
    gate: { instrucao: 'Escreva o próximo título na coluna B da planilha', botoes: [], links: ['planilha'] },
    links: ['planilha'],
    links_abriveis: ['planilha'],
    links_planilha: ['planilha'],
    detalhe: {},
    desde: iso(agora, 60 * 30),
  })

  const grupo = (projeto: string, modo: string, total: number, etapas: ApInboxGrupo['etapas'], extra: Partial<ApInboxGrupo> = {}): ApInboxGrupo => ({
    projeto,
    tipo: 'fila',
    modo,
    total,
    etapas,
    dados_de: tick,
    ...extra,
  })
  const inbox: ApInbox = {
    total: 4,
    terceiros: 4,
    por_dono: { person_a: 4, person_b: 3, terceiro: 1 },
    // 09.3: o editor contratado (sem prazo: sem cobrança) está há 5 h na etapa — os dias inteiros dão 0
    com_terceiros: [
      {
        projeto: 'omega',
        item: 'O.005',
        etapa: 'ferramenta',
        rotulo: 'Ferramenta (principal)',
        titulo: 'Tire Pressure: the truth',
        quem: 'o editor contratado',
        desde: editor.desde,
        dias: 0,
        prazo_dias: null,
        vencido: false,
        responsavel: 'person_a',
      },
    ],
    gerado_em: tick,
    grupos: [
      grupo('alpha', 'autonomo', 1, [{ etapa: 'titulo', rotulo: 'Falta título', itens: [bAlfa] }], { por_dono: { person_a: 1, person_b: 0, terceiro: 0 } }),
      grupo('beta', 'autonomo', 2, [
        { etapa: '(parados)', rotulo: 'Parados', itens: [bMapasParado] },
        { etapa: 'roteiro.aprovar', rotulo: 'Aprovar o outline', itens: [bMapas] },
      ], { por_dono: { person_a: 2, person_b: 0, terceiro: 0 } }),
      grupo('gamma', 'autonomo', 1, [{ etapa: 'roteiro.otimizar', rotulo: 'Otimizar a escrita final', itens: [bViagens] }], {
        por_dono: { person_a: 1, person_b: 0, terceiro: 0 },
      }),
      grupo(
        'alpha-comunidade',
        'observar',
        0,
        [{ etapa: 'comunidade.gate', rotulo: 'SIM / NÃO no post', itens: [posts], terceiro: true, quem: 'a sócia' }],
        { tipo: 'comunidade', terceiros: 1, por_dono: { person_a: 0, person_b: 1, terceiro: 0 } },
      ),
      grupo(
        'omega',
        'observar',
        0,
        [
          { etapa: 'gravacao_de', rotulo: 'Narração principal', itens: [narracaoAl], terceiro: true, quem: narracaoAl.quem },
          { etapa: 'ferramenta', rotulo: 'Ferramenta (principal)', itens: [editor], terceiro: true, quem: editor.quem },
          { etapa: 'edicao', rotulo: 'Edição (3 partes + disclaimer)', itens: [edicao], terceiro: true, quem: 'a sócia' },
        ],
        { tipo: 'omega', terceiros: 3, por_dono: { person_a: 0, person_b: 2, terceiro: 1 } },
      ),
    ],
  }

  const projetoEstado = (id: string, modo: ApProjeto['modo'], c: Partial<ApContagens>): ApProjeto => ({
    id,
    tipo: 'fila',
    slug: id,
    modo,
    inativo: null,
    erro: null,
    avisos: [],
    contagens: contagens(c),
    rodando: [],
    mais_antigo_dele: null,
    dados_de: tick,
  })
  const estado: ApEstado = {
    versao: 1,
    gerado_em: tick,
    daemon: { vivo: true, ultimo_tick: tick, pausado: false, tick_segundos: 60 },
    projetos: [
      projetoEstado('alpha', 'autonomo', { total: 6, humano: 1, fim: 5 }),
      projetoEstado('beta', 'autonomo', { total: 5, humano: 1, parados: 1, fim: 3 }),
      projetoEstado('gamma', 'autonomo', { total: 4, humano: 1, fim: 3 }),
      { ...projetoEstado('omega', 'observar', { total: 9, terceiro: 3, fim: 3 }), tipo: 'omega', slug: null },
    ],
  }

  const config: ApConfig = {
    modos: { alpha: 'autonomo', beta: 'autonomo', gamma: 'autonomo', omega: 'observar' },
    tick_segundos: 60,
    pausado: false,
    senha_ligada: false,
    modos_validos: ['autonomo', 'observar', 'pausado'],
  }
  const pendencias: ApPendencias = {
    arquivo: 'PENDENCIAS.md',
    mtime: agora - 3_600_000,
    secoes: [],
    por_projeto: {},
  }
  const agentes: { agentes: ApAgente[] } = {
    agentes: [
      { nome: 'agent-script', tipo: 'agente', projetos: ['beta'], etapas: ['roteiro.escrita'], estado: 'parada', rodando: [], paradas: [{ projeto: 'beta', item: 'J.004', etapa: 'roteiro.escrita', quando: iso(agora, 300) }], ultimo_job: null },
      { nome: 'gamma-script-writer', tipo: 'agente', projetos: ['gamma'], etapas: ['roteiro.escrita'], estado: 'parado', rodando: [], paradas: [], ultimo_job: null },
    ],
  }

  const mapa = mapaGlobal(comDono(alpha), comDono(gamma)).filter((p) => ['alpha', 'gamma', 'beta'].includes(p.projeto))
  const detalheM011: ApItemDetalhe = {
    item: bMapas,
    historico: [
      { de: null, para: 'roteiro.pesquisa', quando: iso(agora, 60 * 28), por: 'sonda' },
      { de: 'roteiro.outline', para: 'roteiro.aprovar', quando: iso(agora, 190), por: 'sonda' },
    ],
    jobs: [
      { id: 31, acao: 'roteiro_ate_pausa', tipo: 'ia', etapa: 'roteiro.pesquisa', inicio: iso(agora, 260), fim: iso(agora, 190), rc: 0, verificado: 'avançou → roteiro.aprovar', motivo: null, vivo: false, tem_log: true, custo_usd_equivalente: 14.2, por_pedido: null },
    ],
    arquivos: [
      { nome: 'outline', rotulo: 'Outline', tipo: 'arquivo', caminho: 'C:/exemplo/J.011/outline.md', ver: '/autopilot/itens/beta/J.011/arquivo/outline' },
      { nome: 'planilha', rotulo: 'Planilha', tipo: 'link', abrir: '/autopilot/abrir/beta/J.011/planilha' },
      { nome: 'painel', rotulo: 'Painel do vídeo', tipo: 'link', abrir: '/autopilot/abrir/beta/J.011/painel' },
      { nome: 'doc_roteiro', rotulo: 'Doc do roteiro', tipo: 'link', abrir: '/autopilot/abrir/beta/J.011/doc_roteiro' },
    ],
    marcas: {},
    etapas: [
      { id: 'roteiro.pesquisa', rotulo: 'Pesquisa', ator: 'ia' },
      { id: 'roteiro.aprovar', rotulo: 'Aprovar o outline', ator: 'humano' },
      { id: 'roteiro.escrita', rotulo: 'Escrita', ator: 'ia' },
    ],
  }

  const chaves: Record<string, unknown> = {
    '/_leitura': {
      versao: '1.12.0',
      ultimo_tick: tick,
      gerado_em: iso(agora, 0.2),
      pausado: false,
      tick_segundos: 60,
      dados_de: { alpha: tick, beta: tick, gamma: tick, omega: tick, 'alpha-comunidade': tick },
    },
    '/autopilot/estado': estado,
    '/autopilot/inbox': inbox,
    '/autopilot/mapa': { gerado_em: tick, daemon: estado.daemon, projetos: mapa },
    '/autopilot/pendencias': pendencias,
    '/autopilot/agentes': agentes,
    '/autopilot/config': config,
    '/autopilot/botoes': { botoes: BOTOES },
    '/api/data': dadosDoHub(agora),
    '/autopilot/itens/beta/J.011': detalheM011,
    '/autopilot/itens/beta/J.011/arquivo/outline': {
      texto: '# Os 10 rios mais longos do país\n\n1. Abertura: o Reno como espinha do país\n2. O Danúbio nasce na Floresta Negra\n3. O Elba e a divisão de Dresden\n',
      // 08.3: a prova que o PC publica junto do texto (de exemplo)
      prova: { v: 1, etapa: 'roteiro.aprovar', outline: { arquivo: 'outline.v1.md', versao: 1, sha256: '0123456789abcdef'.repeat(4) } },
    },
  }
  // (o «beta» de exemplo é o mapa do alpha com outro nome: os nós dele são do projeto «beta», como o PC os manda)
  const comoMaps = (g: ApGrafo): ApGrafo => ({
    ...g,
    projeto: 'beta',
    slug: 'beta',
    nos: g.nos.map((n) => ({ ...n, projeto: n.projeto.replace(/^alpha/, 'beta') })),
    fichas: g.fichas.map((f) => ({ ...f, projeto: f.projeto.replace(/^alpha/, 'beta') })),
    ramos: g.ramos.map((r) => ({ ...r, projeto: r.projeto.replace(/^alpha/, 'beta') })),
  })
  for (const g of [comDono(alpha), comDono(gamma), comDono(comoMaps(alpha))] as ApGrafo[]) {
    chaves[`/autopilot/projetos/${g.projeto}/loop`] = { ...g, gerado_em: tick }
    chaves[`/autopilot/projetos/${g.projeto}/itens`] = { projeto: g.projeto, modo: g.modo, itens: [], contagem: {} }
  }
  return chaves
}
