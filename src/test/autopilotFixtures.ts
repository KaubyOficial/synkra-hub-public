import type {
  ApAgente,
  ApBotao,
  ApContagens,
  ApFicha,
  ApGrafo,
  ApInbox,
  ApItem,
  ApItemDetalhe,
  ApMapaProjeto,
  Ator,
} from '../lib/autopilot.ts'

const AGORA = Date.now()
const iso = (horasAtras: number) => new Date(AGORA - horasAtras * 3600_000).toISOString()

export function item(over: Partial<ApItem> = {}): ApItem {
  return {
    projeto: 'beta',
    item: 'J.011',
    tipo: 'video',
    codigo: 'J.011.',
    etapa: 'roteiro.aprovar',
    rotulo: 'Aprovar o outline',
    ator: 'humano',
    sub_loop: '',
    agentes: [],
    fim: false,
    dele: true,
    gate: { instrucao: 'Leia o outline e aprove', botoes: ['aprovar_outline', 'ajustes'], links: ['outline', 'planilha'] },
    links: ['outline', 'planilha'],
    desde: iso(2),
    avisos: [],
    parada: null,
    detalhe: { titulo: 'Title J.011', linha: 12 },
    ...over,
  }
}

/** 3 projetos, 1 parada, 1 "falta título" (o gate `titulo` do canal, com o link da planilha). */
export const INBOX: ApInbox = {
  total: 4,
  gerado_em: iso(0),
  grupos: [
    {
      projeto: 'alpha',
      tipo: 'fila',
      modo: 'autonomo',
      total: 1,
      etapas: [
        {
          etapa: 'titulo',
          rotulo: 'Falta título',
          itens: [
            item({
              projeto: 'alpha',
              item: 'K.proximo',
              tipo: 'proximo',
              codigo: '',
              etapa: 'titulo',
              rotulo: 'Falta título',
              gate: { instrucao: 'Escreva o próximo título na col B', botoes: [], links: ['planilha'] },
              links: ['planilha'],
              detalhe: {},
              desde: iso(80),
            }),
          ],
        },
      ],
    },
    {
      projeto: 'beta',
      tipo: 'fila',
      modo: 'autonomo',
      total: 2,
      etapas: [
        {
          etapa: '(parados)',
          rotulo: 'Parados',
          itens: [
            item({
              item: 'J.004',
              etapa: 'roteiro.escrita',
              rotulo: 'Escrita + gate + Doc',
              ator: 'ia',
              gate: null,
              parada: { origem: 'autopilot', erro: 'terminou sem avançar — ler o log', tem_log: true },
              desde: iso(5),
            }),
          ],
        },
        { etapa: 'roteiro.aprovar', rotulo: 'Aprovar o outline', itens: [item()] },
      ],
    },
    {
      projeto: 'gamma',
      tipo: 'fila',
      modo: 'observar',
      total: 1,
      etapas: [
        {
          etapa: 'roteiro.otimizar',
          rotulo: 'Otimizar a escrita final',
          itens: [
            item({
              projeto: 'gamma',
              item: 'H.009',
              etapa: 'roteiro.otimizar',
              rotulo: 'Otimizar a escrita final',
              gate: { instrucao: 'Lapide o roteiro no Doc', botoes: ['escrita_final_ok'], links: ['doc_roteiro'] },
              links: ['doc_roteiro'],
              desde: iso(1),
            }),
          ],
        },
      ],
    },
  ],
}

export const BOTOES: Record<string, ApBotao> = {
  aprovar_outline: { campos: [], escopo: false, pesado: false, depois: null },
  aprovar_outline_com_problemas: { campos: ['fala'], escopo: false, pesado: false, depois: null },
  ajustes: { campos: ['fala'], escopo: false, pesado: false, depois: 'roteiro_responder' },
  decisao: { campos: ['fala'], escopo: true, pesado: false, depois: null },
  decisao_politica: { campos: ['fala', 'politica'], escopo: true, pesado: false, depois: null },
  aceitar_material: { campos: ['fala'], escopo: false, pesado: false, depois: null },
  pesquisar_mais: { campos: [], escopo: false, pesado: false, depois: 'roteiro_responder' },
  trocar_titulo: { campos: ['fala', 'titulo'], escopo: false, pesado: false, depois: null },
  descartar_short: { campos: [], escopo: false, pesado: false, depois: null },
  escrita_final_ok: { campos: [], escopo: false, pesado: false, depois: null },
  lancar_montagem: { campos: [], escopo: false, pesado: true, depois: null },
  ok_short: { campos: [], escopo: false, pesado: true, depois: null },
  marcar_publicado: { campos: ['url'], escopo: false, pesado: false, depois: null },
  alerta_visto: { campos: [], escopo: false, pesado: false, depois: null },
  relancar: { campos: [], escopo: false, pesado: false, depois: null },
}

export function detalhe(it: ApItem = item()): ApItemDetalhe {
  return {
    item: it,
    historico: [
      { de: null, para: 'roteiro.pesquisa', quando: iso(30), por: 'sonda', item: 'J.L12' },
      { de: 'roteiro.outline', para: 'roteiro.aprovar', quando: iso(2), por: 'sonda' },
    ],
    jobs: [
      {
        id: 3,
        acao: 'roteiro_ate_pausa',
        tipo: 'ia',
        etapa: 'roteiro.pesquisa',
        inicio: iso(3),
        fim: iso(2),
        rc: 0,
        verificado: 'avançou → roteiro.aprovar',
        motivo: null,
        vivo: false,
        tem_log: true,
        custo_usd_equivalente: 16.41,
        por_pedido: null,
      },
    ],
    arquivos: [
      { nome: 'outline', rotulo: 'Outline', tipo: 'arquivo', caminho: 'C:/x/outline.v2.md', ver: '/autopilot/itens/beta/J.011/arquivo/outline' },
      { nome: 'revisao', rotulo: 'Revisão do outline', tipo: 'arquivo', caminho: 'C:/x/revisao.md', ver: '/autopilot/itens/beta/J.011/arquivo/revisao' },
      { nome: 'planilha', rotulo: 'Planilha', tipo: 'link', abrir: '/autopilot/abrir/beta/J.011/planilha' },
    ],
    marcas: {},
    etapas: [
      { id: 'roteiro.pesquisa', rotulo: 'Pesquisa', ator: 'ia' },
      { id: 'roteiro.aprovar', rotulo: 'Aprovar o outline', ator: 'humano' },
      { id: 'roteiro.escrita', rotulo: 'Escrita', ator: 'ia' },
    ],
  }
}

export const AGENTES: ApAgente[] = Array.from({ length: 10 }, (_, n) => ({
  nome: `agente-${n}`,
  tipo: n % 3 === 0 ? 'motor' : 'agente',
  projetos: n < 5 ? ['beta'] : ['alpha'],
  etapas: ['roteiro.escrita'],
  estado: n === 0 ? 'rodando' : n === 1 ? 'parada' : 'parado',
  rodando: n === 0 ? [{ projeto: 'beta', item: 'J.009', etapa: 'narracao', desde: iso(1), acao: 'run_a' }] : [],
  paradas: n === 1 ? [{ projeto: 'beta', item: 'J.004', etapa: 'roteiro.escrita', quando: iso(5) }] : [],
  ultimo_job:
    n < 4
      ? { id: n, projeto: 'beta', item: 'J.009', acao: 'x', inicio: iso(1), fim: iso(0.5), rc: 0, custo_usd_equivalente: 0.97 }
      : null,
}))

/** fetch falso: responde pelas rotas que o teste registra; o resto = 404. Guarda as chamadas. */
export function fetchFalso(rotas: Record<string, unknown | ((init?: RequestInit) => unknown)>) {
  const chamadas: { url: string; init?: RequestInit }[] = []
  const fn = async (url: string, init?: RequestInit) => {
    chamadas.push({ url, init })
    const chave = Object.keys(rotas).find((k) => url.startsWith(k))
    if (!chave) return new Response(JSON.stringify({ erro: 'não achei' }), { status: 404 })
    const v = rotas[chave]
    const corpo = typeof v === 'function' ? (v as (i?: RequestInit) => unknown)(init) : v
    return new Response(typeof corpo === 'string' ? corpo : JSON.stringify(corpo), { status: 200 })
  }
  return { fn, chamadas }
}

// ── Épico 04 · 04.4: a visão global com 9 projetos (7 ativos + 1 pausado) ──

function contagensDe(fs: ApFicha[]): ApContagens {
  const vivos = fs.filter((f) => !f.fim)
  return {
    total: fs.length,
    humano: vivos.filter((f) => f.dele && !f.parada).length,
    ia: 0,
    codigo: 0,
    terceiro: vivos.filter((f) => !f.dele && !f.parada).length,
    parados: vivos.filter((f) => f.parada).length,
    fim: fs.length - vivos.length,
  }
}

function projetoDoMapa(g: ApGrafo, extra: Partial<ApMapaProjeto> = {}): ApMapaProjeto {
  const meus = g.fichas.filter((f) => f.dele && !f.fim && f.desde).map((f) => f.desde as string)
  return {
    ...g,
    contagens: contagensDe(g.fichas),
    mais_antigo_dele: meus.length ? meus.sort()[0] : null,
    inativo: null,
    ...extra,
  }
}

/** Um canal novo a partir do grafo de outro: troca o nome e o prefixo dos itens; `fichas` filtra as que ficam. */
function clonar(g: ApGrafo, projeto: string, prefixo: string, fichas: (f: ApFicha) => boolean = () => true): ApGrafo {
  const de = g.projeto
  const ren = (p: string) => p.replace(de, projeto)
  return {
    ...g,
    projeto,
    slug: projeto,
    ramos: g.ramos.map((r) => ({ ...r, projeto: ren(r.projeto) })),
    nos: g.nos.map((n) => ({ ...n, projeto: ren(n.projeto) })),
    fichas: g.fichas.filter(fichas).map((f) => ({ ...f, projeto: ren(f.projeto), item: prefixo + f.item.slice(1) })),
  }
}

/** Um loop simples em linha (aqui só a forma). */
function linear(projeto: string, etapas: [string, string, Ator | null][], fichas: Partial<ApFicha>[]): ApGrafo {
  const nos = etapas.map(([id, rotulo, ator], x) => ({
    id, rotulo, ator, agentes: [], x, y: 0, ramo: '', projeto, fim: ator === null, desvio: false, gate: ator === 'humano',
  }))
  return {
    projeto, tipo: 'outro', modo: 'observar', slug: projeto, nos,
    arestas: nos.slice(1).map((n, i) => ({ de: nos[i].id, para: n.id, tipo: 'principal' as const })),
    ramos: [],
    fichas: fichas.map((f, i) => ({
      projeto, item: `${projeto}-${i}`, no: nos[0].id, tipo: 'video' as const, titulo: '', desde: iso(5 + i),
      rodando: false, parada: false, dele: false, fim: false, agente: null, acao: null, ...f,
    })),
    avisos: [],
    grade: { x_min: 0, x_max: nos.length - 1, y_min: 0, y_max: 0 },
  }
}

export function mapaGlobal(alpha: ApGrafo, gamma: ApGrafo): ApMapaProjeto[] {
  return [
    projetoDoMapa(alpha),
    projetoDoMapa(gamma),
    projetoDoMapa(clonar(alpha, 'delta', 'A', (f) => !f.parada)),
    projetoDoMapa(clonar(gamma, 'epsilon', 'I', () => false)),
    projetoDoMapa(clonar(alpha, 'zeta', 'R', (f) => f.fim || f.rodando)),
    projetoDoMapa(clonar(gamma, 'beta', 'M')),
    projetoDoMapa(
      linear('omega', [['f.roteiro', 'Roteiro', 'ia'], ['f.revisar', 'Revisar', 'humano'], ['f.publicar', 'Publicar', 'codigo'], ['f.fim', 'No ar', null]], [
        { no: 'f.revisar', dele: true, desde: iso(100) },
        { no: 'f.revisar', dele: true },
        { no: 'f.publicar', parada: true },
        { no: 'f.publicar', parada: true },
      ]),
    ),
    projetoDoMapa(
      linear('theta', [['o.compor', 'Compor', 'ia'], ['o.render', 'Render', 'codigo'], ['o.fim', 'No ar', null]], [
        { no: 'o.render', rodando: true, agente: 'render' },
      ]),
    ),
    {
      ...projetoDoMapa(linear('kappa', [['w.a', 'Roteiro', 'ia'], ['w.fim', 'No ar', null]], [])),
      modo: 'pausado',
      inativo: 'canal pausado desde 09/2026 — retomar quando o certificado sair',
    },
  ]
}
