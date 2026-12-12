import type { ApEstado, ApInbox, ApInboxGrupo, ApItem, ApProjeto } from '../lib/autopilot.ts'

/**
 * Um inbox do hub LOCAL com tudo o que muda de cara: item do Alex, parada, item da sócia (com e sem `espera`), o do
 * narrador + sócia, «ninguém roda» e um projeto com a leitura falhando. Horas FIXAS (nada depende do relógio da
 * máquina). A 08.5 provou que a tela do hub local com isto é a mesma de antes: `inicio-local.baseline.html` foi gravado
 * com o código ANTES da story, e o teste `Visao085.test.tsx` compara byte a byte com o de agora.
 *
 * Os campos novos (`dono`, `por_dono`, `links_so_pc_online`) NÃO entram aqui de propósito: o hub local tem de
 * desenhar igual também com um PC que ainda não os manda.
 */
export const AGORA_FIXO = '2026-11-30T15:00:00-03:00'
const h = (horasAtras: number) => new Date(Date.parse(AGORA_FIXO) - horasAtras * 3600_000).toISOString()

function it(over: Partial<ApItem>): ApItem {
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
    links_abriveis: ['planilha'],
    desde: h(2),
    avisos: [],
    parada: null,
    detalhe: { titulo: 'Os 10 rios mais longos do país', linha: 12 },
    ...over,
  }
}

const parada = it({
  item: 'J.004',
  etapa: 'roteiro.escrita',
  rotulo: 'Escrita + gate + Doc',
  ator: 'ia',
  gate: null,
  parada: { origem: 'autopilot', erro: 'terminou sem avançar — ler o log', tem_log: true },
  o_que_fazer: 'Leia o log e toque em «Relançar».',
  desde: h(30),
  detalhe: { titulo: 'Por que o país tem tantos castelos', linha: 7 },
})
const outline = it({})
const titulo = it({
  projeto: 'alpha',
  item: 'K.proximo',
  tipo: 'proximo',
  codigo: '',
  etapa: 'titulo',
  rotulo: 'Falta título',
  gate: { instrucao: 'Escreva o próximo título na col B', botoes: [], links: ['planilha'] },
  links: ['planilha'],
  detalhe: {},
  desde: h(80),
})
const post = it({
  projeto: 'alpha-comunidade',
  item: 'K-P-0012',
  tipo: 'post',
  codigo: '',
  etapa: 'comunidade.gate',
  rotulo: 'SIM / NÃO no post',
  ator: 'terceiro',
  dele: false,
  de_terceiro: true,
  quem: 'a sócia',
  espera: 'a sócia escrever SIM ou NÃO no post',
  gate: { instrucao: 'Escreva SIM ou NÃO na col J (DECISÃO) da linha 4', botoes: [], links: ['aba_comunidade'] },
  links: ['aba_comunidade'],
  links_abriveis: ['aba_comunidade'],
  detalhe: { linha: 4, tipo_post: 'enquete', previa_pt: 'Qual rio é o mais bonito?' },
  desde: h(20),
})
const edicao = it({
  projeto: 'omega',
  item: 'O.003',
  etapa: 'edicao',
  rotulo: 'Edição (3 partes + disclaimer)',
  ator: 'terceiro',
  dele: false,
  de_terceiro: true,
  quem: 'a sócia',
  espera: 'a sócia juntar as 3 partes, pôr o disclaimer e marcar a col G (EDIÇÃO) = SIM',
  gate: null,
  links: ['planilha'],
  detalhe: { titulo: 'Bike Reset' },
  desde: h(50),
})
const narracao = it({
  projeto: 'omega',
  item: 'O.002',
  etapa: 'gravacao_de',
  rotulo: 'Narração principal',
  ator: 'terceiro',
  dele: false,
  de_terceiro: true,
  quem: 'o locutor (freelancer) e a sócia',
  espera: 'o locutor gravar a narração; a sócia cortar em 3 partes e subir no Drive (OA002L1–3)',
  gate: null,
  links: ['planilha'],
  detalhe: { titulo: 'Bike Reset' },
  desde: h(100),
})
const upload = it({
  projeto: 'omega',
  item: 'O.004',
  etapa: 'upload',
  rotulo: 'Agendar a publicação (canal principal)',
  gate: { instrucao: 'Agende o O.004 no canal principal e marque SIM na col H', botoes: [], links: ['planilha', 'studio'] },
  links: ['planilha', 'studio'],
  links_abriveis: ['planilha', 'studio'],
  detalhe: { titulo: 'Bike Plan 2027' },
  desde: h(10),
})
const semDono = it({
  projeto: 'gamma',
  item: 'H.003',
  etapa: 'roteiro.escrita',
  rotulo: 'Escrita + gate + Doc',
  ator: 'ia',
  dele: false,
  gate: null,
  sem_dono: 'ninguém roda: o projeto está em «só observar»',
  detalhe: { titulo: 'Cycling in country X' },
  desde: h(8),
})

const grupo = (over: Partial<ApInboxGrupo> & Pick<ApInboxGrupo, 'projeto' | 'etapas'>): ApInboxGrupo => ({
  tipo: 'fila',
  modo: 'autonomo',
  total: 0,
  dados_de: h(0.1),
  ...over,
})

export const INBOX_LOCAL: ApInbox = {
  total: 4,
  terceiros: 3,
  sem_dono: 1,
  com_erro: ['delta'],
  gerado_em: h(0.1),
  grupos: [
    grupo({
      projeto: 'delta',
      total: 0,
      erro: 'planilha fora do ar',
      dados_de: h(5),
      etapas: [],
    }),
    grupo({
      projeto: 'beta',
      total: 2,
      etapas: [
        { etapa: '(parados)', rotulo: 'Parados', itens: [parada], terceiro: false, quem: null },
        { etapa: 'roteiro.aprovar', rotulo: 'Aprovar o outline', itens: [outline], terceiro: false, quem: null },
      ],
    }),
    grupo({
      projeto: 'alpha',
      total: 1,
      etapas: [{ etapa: 'titulo', rotulo: 'Falta título', itens: [titulo], terceiro: false, quem: null }],
    }),
    grupo({
      projeto: 'omega',
      tipo: 'omega',
      modo: 'observar',
      total: 1,
      terceiros: 2,
      etapas: [
        { etapa: 'upload', rotulo: 'Agendar a publicação (canal principal)', itens: [upload], terceiro: false, quem: null },
        { etapa: 'gravacao_de', rotulo: 'Narração principal', itens: [narracao], terceiro: true, quem: narracao.quem },
        { etapa: 'edicao', rotulo: 'Edição (3 partes + disclaimer)', itens: [edicao], terceiro: true, quem: 'a sócia' },
      ],
    }),
    grupo({
      projeto: 'alpha-comunidade',
      tipo: 'comunidade',
      modo: 'observar',
      total: 0,
      terceiros: 1,
      etapas: [{ etapa: 'comunidade.gate', rotulo: 'SIM / NÃO no post', itens: [post], terceiro: true, quem: 'a sócia' }],
    }),
    grupo({
      projeto: 'gamma',
      modo: 'observar',
      total: 0,
      sem_dono: 1,
      etapas: [
        { etapa: '(ninguém roda)', rotulo: 'Ninguém roda', itens: [semDono], terceiro: false, quem: null, sem_dono: true },
      ],
    }),
  ],
}

const proj = (over: Partial<ApProjeto> & Pick<ApProjeto, 'id'>): ApProjeto => ({
  tipo: 'fila',
  slug: null,
  modo: 'autonomo',
  inativo: null,
  erro: null,
  avisos: [],
  contagens: { total: 0, humano: 0, ia: 0, codigo: 0, terceiro: 0, parados: 0, fim: 0 },
  rodando: [],
  mais_antigo_dele: null,
  ...over,
})

export const ESTADO_LOCAL: ApEstado = {
  versao: 1,
  gerado_em: h(0.1),
  daemon: { vivo: true, ultimo_tick: h(0.1), pausado: false },
  projetos: [
    proj({ id: 'beta', contagens: { total: 5, humano: 1, ia: 0, codigo: 0, terceiro: 0, parados: 1, fim: 3 } }),
    proj({ id: 'alpha', contagens: { total: 6, humano: 1, ia: 0, codigo: 0, terceiro: 0, parados: 0, fim: 5 } }),
    proj({
      id: 'omega',
      tipo: 'omega',
      modo: 'observar',
      contagens: { total: 9, humano: 1, ia: 1, codigo: 1, terceiro: 2, parados: 0, fim: 3 },
    }),
    proj({ id: 'delta', erro: 'planilha fora do ar' }),
    proj({ id: 'gamma', modo: 'observar', contagens: { total: 4, humano: 0, ia: 0, codigo: 0, terceiro: 0, parados: 0, fim: 3, sem_dono: 1 } }),
  ],
}
