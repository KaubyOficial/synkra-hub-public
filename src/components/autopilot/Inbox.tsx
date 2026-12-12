import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAutopilotStore } from '../../store/useAutopilotStore.ts'
import { MODO_NUVEM } from '../../lib/modo.ts'
import { AbrirLinkNuvem } from '../nuvem/AbrirLinkNuvem.tsx'
import { SeletorVisaoNuvem } from '../nuvem/SeletorVisaoNuvem.tsx'
import { SoNoPc } from '../nuvem/SoNoPc.tsx'
import { useAgora } from '../../lib/useAgora.ts'
import { desde, naRedeDeCasa, type ApInbox, type ApInboxGrupo, type ApItem, type ApProjeto } from '../../lib/autopilot.ts'
import { ganchos } from '../../lib/nuvem/ganchos.ts'
import {
  NOME_PESSOA,
  contarGrupo,
  donoDe,
  fatiaDoDono,
  inboxDaPessoa,
  inboxTemDono,
  itensDoInbox,
  palavraDaVisao,
  rotuloDono,
  soNinguemRoda,
  tituloEsperando,
  type Dono,
  type Olhar,
  PESSOA_A,
  PESSOA_B,
  type PessoaChave,
} from '../../lib/pessoa.ts'
import { AtorChip, AvisoDeRitmo, Cartao, Desde } from './Pecas.tsx'
import { ComTerceiros } from './ComTerceiros.tsx'
import { Botoes } from './Botoes.tsx'
import { quadro, type CorIdade, type ResumoGrupo } from '../../lib/quadro.ts'
import { esperandoDaEmpresa, esperandoDaPessoa, juntarComTerceiros, type PendenciaProcesso } from '../../lib/processos.ts'
import { usePendenciasProcessos } from '../../lib/usePendenciasProcessos.ts'
import { PendenciasProcessos } from '../processos/PendenciasProcessos.tsx'
import { ProcessosEmpresa } from '../processos/ProcessosEmpresa.tsx'

const ROTULO_LINK: Record<string, string> = {
  planilha: 'planilha',
  doc_roteiro: 'Doc do roteiro',
  doc_postagem: 'Doc de postagem',
  outline: 'outline',
  painel: 'painel',
  painel_projeto: 'painel do projeto',
  aba_shorts: 'aba SHORTS',
  aba_comunidade: 'aba COMUNIDADE',
  studio: 'Studio',
  faktencheck: 'conferência',
}

export function linkDoItem(it: ApItem) {
  return `/a/${encodeURIComponent(it.projeto)}/${encodeURIComponent(it.item)}`
}

/** Links da linha: os do gate + (numa parada da montagem) o painel. Só vira link o que abre de verdade
 *  (`links_abriveis`); arquivo do PC vira «ver na página do item»; o que só abre no PC diz isso (06.1, R3-3/R3-4). */
function linksDaLinha(it: ApItem, daPessoa = false) {
  const doGate = (it.gate?.links ?? []).filter((l) => l !== 'outline')
  // 08.5: etapa de uma pessoa SEM gate (os passos da Sam na Omega): o link da fonte (a planilha) é o que ela abre
  const semGate = daPessoa && !it.gate ? it.links.filter((l) => l !== 'outline') : []
  const daParada = it.parada?.origem === 'painel' ? ['painel_projeto', 'painel'] : []
  const nomes = [...new Set([...doGate, ...semGate, ...daParada])].filter((l) => it.links.includes(l))
  const abriveis = new Set(it.links_abriveis ?? it.links)
  return {
    remotos: nomes.filter((l) => abriveis.has(l)),
    locais: nomes.filter((l) => !abriveis.has(l)),
    soPc: new Set(it.links_so_pc ?? []),
  }
}

function LinhaInbox({ it, olhar }: { it: ApItem; olhar: Olhar }) {
  const dono = donoDe(it)
  const { remotos, locais, soPc } = linksDaLinha(it, olhar.nuvem && !it.de_terceiro && dono === PESSOA_B)
  const naRede = naRedeDeCasa()
  // 08.5 (d): o que a nuvem não guarda (painel local, caminho do PC, rede interna): «só no PC». A planilha abre pela tabela `links`
  const soPcOnline = new Set(olhar.nuvem ? (it.links_so_pc_online ?? []) : [])
  // R3-10: o post diz a linha, o tipo e o começo do texto em PT (14 linhas iguais não ajudam ninguém)
  const linhaPost =
    it.tipo === 'post' && it.detalhe?.linha
      ? `linha ${it.detalhe.linha}${it.detalhe.tipo_post ? ` · ${String(it.detalhe.tipo_post)}` : ''}${
          it.detalhe.previa_pt ? ` · «${String(it.detalhe.previa_pt)}»` : ''
        }`
      : ''
  return (
    <li className="flex flex-col gap-2 border-b border-border py-3 last:border-0" data-testid={`inbox-${it.item}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Link to={linkDoItem(it)} className="font-mono text-sm font-semibold hover:text-accent">
          {it.item}
        </Link>
        <AtorChip
          ator={it.ator}
          parada={!!it.parada}
          rotulo={olhar.nuvem ? rotuloDono(dono, it.quem) : undefined}
          dono={olhar.nuvem ? dono : undefined}
        />
        <span className="min-w-0 flex-1 truncate text-sm text-muted" title={it.detalhe?.titulo ?? ''}>
          {it.detalhe?.titulo ?? linhaPost}
        </span>
        <Desde iso={it.desde} />
      </div>
      {it.cobranca && (
        <p className="text-sm font-semibold" style={{ color: 'var(--parada)' }} data-testid={`cobrar-${it.item}`}>
          Cobrar {it.cobranca.quem}: {it.item}
          <span className="font-normal text-muted">
            {' '}
            — {it.cobranca.dias} {it.cobranca.dias === 1 ? 'dia' : 'dias'} na etapa, o prazo era de {it.cobranca.prazo_dias}
          </span>
        </p>
      )}
      {it.auto_parou && (
        <p className="text-sm font-semibold" style={{ color: 'var(--parada)' }} data-testid={`auto-parou-${it.item}`}>
          O automático parou em {it.item}
          <span className="font-normal text-muted"> — {it.auto_parou.motivo.slice(0, 160)}</span>
        </p>
      )}
      {it.de_terceiro && !it.cobranca && (
        <p className="text-xs text-muted" data-testid={`terceiro-${it.item}`}>
          ⏳ com {it.quem}
          {it.espera ? `: ${it.espera}` : ''}
        </p>
      )}
      {it.nota && !it.parada && <p className="text-[11px] text-muted">ℹ {it.nota}</p>}
      {it.parada && (
        <details className="text-xs">
          <summary className="cursor-pointer" style={{ color: 'var(--parada)' }}>
            🔴 {String(it.parada.erro ?? 'parada').slice(0, 140)}
          </summary>
          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-surface-2 p-2 text-[11px]">
            {String(it.parada.erro ?? '')}
          </pre>
        </details>
      )}
      {it.parada && it.o_que_fazer && (
        <p className="text-xs" data-testid={`o-que-fazer-${it.item}`}>
          → o que fazer: {it.o_que_fazer}
        </p>
      )}
      {it.gate?.instrucao && <p className="text-xs text-muted">→ {it.gate.instrucao}</p>}
      {/* 08.5: a etapa dela sem gate (Omega): a instrução é o `espera` do registro, dito para quem vai fazer */}
      {olhar.nuvem && !it.de_terceiro && !it.parada && !it.gate?.instrucao && it.espera && (
        <p className="text-xs text-muted" data-testid={`espera-${it.item}`}>
          → {it.espera}
        </p>
      )}
      {it.avisos.length > 0 && (
        <ul className="text-[11px] text-muted">
          {it.avisos.slice(0, 3).map((a) => (
            <li key={a}>⚠ {a}</li>
          ))}
          {it.avisos.length > 3 && (
            <li>
              <Link to={linkDoItem(it)} className="text-accent hover:underline">
                +{it.avisos.length - 3} aviso(s) — ver no item
              </Link>
            </li>
          )}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Botoes item={it} compacto />
        {remotos.map((l) =>
          soPcOnline.has(l) ? (
            <span key={l} className="text-xs text-muted" data-testid={`link-so-pc-${l}`}>
              🔗 {ROTULO_LINK[l] ?? l} <SoNoPc>este link só abre no PC</SoNoPc>
            </span>
          ) : naRede && soPc.has(l) ? (
            <span key={l} className="text-xs text-muted" title="este link não escuta na rede de casa">
              🔗 {ROTULO_LINK[l] ?? l} (só abre no PC)
            </span>
          ) : MODO_NUVEM ? (
            // online: o endereço permanente vem da tabela `links`; sem linha, o clique pede o endereço ao PC (`abrir_link`)
            <AbrirLinkNuvem key={l} projeto={it.projeto} item={it.item} nome={l} rotulo={ROTULO_LINK[l] ?? l}
              planilha={(it.links_planilha ?? []).includes(l)} />
          ) : (
            <a
              key={l}
              href={`/autopilot/abrir/${encodeURIComponent(it.projeto)}/${encodeURIComponent(it.item)}/${l}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-[44px] items-center text-xs text-accent hover:underline sm:min-h-0"
            >
              🔗 {ROTULO_LINK[l] ?? l}
            </a>
          ),
        )}
        {locais.map((l) => (
          <Link
            key={l}
            to={linkDoItem(it)}
            className="inline-flex min-h-[44px] items-center text-xs text-accent hover:underline sm:min-h-0"
          >
            📄 ver {ROTULO_LINK[l] ?? l} na página do item →
          </Link>
        ))}
      </div>
    </li>
  )
}

function LinhaSemDono({ it }: { it: ApItem }) {
  return (
    <li className="border-b border-border py-2 text-xs last:border-0" data-testid={`sem-dono-${it.item}`}>
      <Link to={linkDoItem(it)} className="font-mono font-semibold hover:text-accent">
        {it.item}
      </Link>{' '}
      <span className="text-muted">
        {it.rotulo} — {it.sem_dono}
      </span>
    </li>
  )
}

function Grupo({ g, olhar, palavra }: { g: ApInboxGrupo; olhar: Olhar; palavra: string }) {
  return (
    <Cartao className="mb-3">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <Link to={`/a/${encodeURIComponent(g.projeto)}`} className="font-semibold hover:text-accent">
          {g.projeto}
        </Link>
        <span className="rounded-full bg-surface-2 px-2 text-xs text-muted">{g.total}</span>
        {!!g.terceiros && (
          <span
            className="text-xs text-muted"
            title={`itens esperando outra pessoa (não contam como ${palavra === 'você' ? 'seus' : `de ${palavra}`})`}
          >
            +{g.terceiros} com outra pessoa
          </span>
        )}
        {g.modo !== 'autonomo' && <span className="text-xs text-muted">({g.modo})</span>}
      </div>
      {g.erro && (
        <p className="mb-2 text-xs" style={{ color: 'var(--parada)' }} data-testid={`erro-${g.projeto}`}>
          🔴 A leitura deste projeto falhou: {g.erro}
          {g.dados_de
            ? ` — o que está aqui é da última leitura boa (${desde(g.dados_de).hora}).`
            : ' — sem leitura anterior para mostrar.'}
        </p>
      )}
      {g.etapas.map((e) =>
        e.sem_dono ? (
          <details key={e.etapa} className="mt-2">
            <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-muted">
              Ninguém roda ({e.itens.length})
            </summary>
            <ul>
              {e.itens.map((it) => (
                <LinhaSemDono key={it.item} it={it} />
              ))}
            </ul>
          </details>
        ) : (
          <div key={e.etapa} className="mt-2">
            <h4
              className="text-xs font-semibold uppercase tracking-wide"
              style={{ color: e.etapa === '(parados)' ? 'var(--parada)' : 'var(--color-muted)' }}
            >
              {e.rotulo} ({e.itens.length}){e.terceiro && e.quem ? ` — com ${e.quem}` : ''}
            </h4>
            <ul>
              {e.itens.map((it) => (
                <LinhaInbox key={it.item} it={it} olhar={olhar} />
              ))}
            </ul>
          </div>
        ),
      )}
    </Cartao>
  )
}

/** Ordem do épico: mais paradas primeiro, depois o mais antigo esperando. */
export function ordenarGrupos(grupos: ApInboxGrupo[]): ApInboxGrupo[] {
  // (os parados são do Alex: na lista de outra pessoa a etapa vem marcada `terceiro` e não puxa o projeto para o topo)
  const paradas = (g: ApInboxGrupo) => g.etapas.find((e) => e.etapa === '(parados)' && !e.terceiro)?.itens.length ?? 0
  const maisAntigo = (g: ApInboxGrupo) =>
    Math.min(...g.etapas.flatMap((e) => e.itens.map((i) => (i.desde ? new Date(i.desde).getTime() : Infinity))))
  return [...grupos].sort((a, b) => paradas(b) - paradas(a) || maisAntigo(a) - maisAntigo(b))
}

const COR_IDADE: Record<CorIdade, string> = {
  verde: 'var(--color-st-active)',
  amarelo: 'var(--color-st-wip)',
  vermelho: 'var(--color-st-blocked)',
  sem: 'var(--color-muted)',
}
const NOME_IDADE: Record<CorIdade, string> = { verde: 'menos de 1 dia', amarelo: 'menos de 3 dias', vermelho: '3 dias ou mais', sem: 'sem data' }

/** 07.5: 1 bloco por projeto — nome, quantos esperam você, quantos com terceiro, há quanto tempo o mais antigo espera. */
function BlocoProjeto({
  r,
  aberto,
  onClick,
  palavra,
  pre,
}: {
  r: ResumoGrupo
  aberto: boolean
  onClick: () => void
  palavra: string
  pre: string
}) {
  const d = desde(r.maisAntigo)
  const cor = COR_IDADE[r.cor]
  const com = r.terceiros.length
    ? r.terceiros.map((t) => `${t.n} com ${t.quem}`).join(' · ')
    : r.comTerceiros
      ? `${r.comTerceiros} com outra pessoa`
      : ''
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={aberto}
      data-testid={`${pre}bloco-${r.projeto}`}
      data-idade={r.cor}
      className={`flex min-h-[44px] flex-col gap-0.5 rounded-[var(--radius-card)] border bg-surface p-3 text-left shadow-[var(--shadow)] transition-colors hover:border-accent/60 ${
        aberto ? 'border-accent' : 'border-border'
      }`}
      style={{ borderLeftColor: cor, borderLeftWidth: 4 }}
    >
      <span className="flex items-center gap-1 truncate text-sm font-semibold">
        <span className="truncate">{r.projeto}</span>
        <span aria-hidden="true" className="ml-auto text-xs text-muted">{aberto ? '▾' : '▸'}</span>
      </span>
      <span className="text-xs" data-testid={`${pre}bloco-esperando-${r.projeto}`}>
        <span className="text-base font-bold tabular-nums" style={{ color: r.esperando ? 'var(--ator-humano)' : undefined }}>
          {r.esperando}
        </span>{' '}
        <span className="text-muted">esperando {palavra}</span>
      </span>
      {com && (
        <span className="truncate text-xs text-muted" title={com} data-testid={`${pre}bloco-terceiros-${r.projeto}`}>
          ⏳ {com}
        </span>
      )}
      {d.texto && (
        <span className="text-[11px] tabular-nums" style={{ color: cor }} title={`o mais antigo: ${NOME_IDADE[r.cor]} (desde ${d.hora})`} data-testid={`${pre}bloco-idade-${r.projeto}`}>
          ● o mais antigo espera {d.texto.replace(/^há /, '')}
        </span>
      )}
      {r.erro && <span className="text-[11px]" style={{ color: 'var(--parada)' }}>⚠ leitura falhou</span>}
    </button>
  )
}

interface ListaProps {
  inbox: ApInbox
  olhar: Olhar
  /** «você», «Alex», «Sam»: de quem é a lista */
  palavra: string
  /** o título da seção («Esperando você», «Alex»…) */
  titulo: string
  /** 2 = a lista principal do Início; 3 = uma das pessoas dentro da «Empresa» */
  nivel?: 2 | 3
  /** só a lista principal tem o seletor «Alex | Sam | Empresa» (online) */
  comSeletor?: boolean
  /** prefixo dos `data-testid` quando a mesma tela tem mais de uma lista (a «Empresa») */
  pre?: string
  /** a «Empresa» já escreve a contagem de cada um no título */
  semContagemDeOutros?: boolean
  /** 09.5: o número do título quando há processos (a produção + os processos); sem ele, o do inbox */
  total?: number
  /** 09.5: os processos da empresa que esperam esta pessoa (vão no alto da lista, o vencido primeiro) */
  processos?: readonly PendenciaProcesso[]
}

/** A lista de UMA pessoa: o quadro de projetos, «Ver tudo» e o que ainda espera (a tela de sempre do Alex). */
function InboxLista({ inbox, olhar, palavra, titulo, nivel = 2, comSeletor = false, pre = '', semContagemDeOutros = false, total, processos }: ListaProps) {
  // 07.5: o quadro mostra os projetos; a lista de um só abre ao clicar (2º clique fecha); «Ver tudo» abre todas
  const [aberto, setAberto] = useState<string | null>(null)
  const [verTudo, setVerTudo] = useState(false)
  const comErro = inbox.com_erro ?? inbox.grupos.filter((g) => g.erro).map((g) => g.projeto)
  const agora = useAgora() // a idade anda sozinha, no relógio da faixa do topo (antes congelava no «há 0 min» da última carga)
  const lido = desde(inbox.gerado_em, agora)
  const blocos = quadro(inbox.grupos)
  const grupo = (p: string) => inbox.grupos.find((g) => g.projeto === p)
  const abrirBloco = (p: string) => {
    setVerTudo(false)
    setAberto((a) => (a === p ? null : p))
  }
  // o grupo aberto pode sumir da leitura seguinte: aí não há lista para mostrar
  const aberta = aberto ? grupo(aberto) : undefined
  const Titulo = nivel === 2 ? 'h2' : 'h3'
  return (
    <section className="mb-6" aria-label={titulo} data-testid={pre ? `${pre}secao` : undefined}>
      {comSeletor && olhar.nuvem && <SeletorVisaoNuvem />}
      <div className="mb-2 flex flex-wrap items-baseline gap-x-2">
        <Titulo className={nivel === 2 ? 'text-lg font-semibold' : 'text-base font-semibold'}>
          {titulo} <span className="text-sm font-normal text-muted">{total ?? inbox.total}</span>
          {!semContagemDeOutros && !!inbox.terceiros && (
            <span className="ml-2 text-sm font-normal text-muted">· {inbox.terceiros} com outra pessoa</span>
          )}
          {!!inbox.sem_dono && <span className="ml-2 text-sm font-normal text-muted">· {inbox.sem_dono} que ninguém roda</span>}
        </Titulo>
        {inbox.grupos.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setAberto(null)
              setVerTudo((v) => !v)
            }}
            aria-pressed={verTudo}
            data-testid={`${pre}ver-tudo`}
            className="ml-auto inline-flex min-h-[44px] items-center text-xs text-accent hover:underline sm:min-h-0"
          >
            {verTudo ? 'Recolher a lista' : 'Ver tudo'}
          </button>
        )}
      </div>
      {lido.texto && nivel === 2 && (
        <p className="-mt-1 mb-2 text-xs text-muted" title={`lido das fontes em ${lido.hora}`}>
          lido das fontes {lido.texto}
        </p>
      )}
      {comErro.length > 0 && (
        <p className="mb-3 text-sm" style={{ color: 'var(--parada)' }} role="alert">
          ⚠ A leitura falhou em {comErro.join(', ')}: o que espera {palavra} ali pode não estar nesta lista.
        </p>
      )}
      {processos && <PendenciasProcessos pendencias={processos} pre={pre} />}
      {inbox.grupos.length === 0 ? (
        !processos?.length && (
          <Cartao>
            <p className="text-sm text-muted">Nada esperando {palavra} agora. 🎉</p>
          </Cartao>
        )
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4" data-testid={`${pre}quadro-inbox`}>
            {blocos.flatMap((r) => {
              const nodes = [
                <BlocoProjeto
                  key={r.projeto}
                  r={r}
                  palavra={palavra}
                  pre={pre}
                  aberto={aberto === r.projeto}
                  onClick={() => abrirBloco(r.projeto)}
                />,
              ]
              if (aberto === r.projeto && aberta) {
                nodes.push(
                  <div key={`${r.projeto}-lista`} className="col-span-full" data-testid={`${pre}lista-${r.projeto}`}>
                    <Grupo g={aberta} olhar={olhar} palavra={palavra} />
                  </div>,
                )
              }
              return nodes
            })}
          </div>
          {verTudo && (
            <div className="mt-3" data-testid={`${pre}lista-tudo`}>
              {ordenarGrupos(inbox.grupos).map((g) => (
                <Grupo key={g.projeto} g={g} olhar={olhar} palavra={palavra} />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}

// 09.3: os terceiros não têm mais coluna aqui — «Com terceiros» (logo abaixo) é o único lugar deles, com os dias e o prazo
const DONOS_DA_EMPRESA: { dono: Dono; titulo: string }[] = [
  { dono: PESSOA_A, titulo: NOME_PESSOA[PESSOA_A] },
  { dono: PESSOA_B, titulo: NOME_PESSOA[PESSOA_B] },
]

/**
 * 08.5 — «Empresa»: tudo o que espera gente, AGRUPADO POR PESSOA e com as contagens. Cada item aparece uma vez (na lista de
 * quem está com ele); a conta é a soma das duas pessoas + os terceiros. O que ninguém roda fica à parte, fora da conta.
 */
function InboxEmpresa({ inbox, olhar }: { inbox: ApInbox; olhar: Olhar }) {
  const calc = usePendenciasProcessos() // 09.5: os processos entram na conta
  const c = esperandoDaEmpresa(inbox, calc)
  const agora = useAgora() // a idade anda sozinha, no relógio da faixa do topo (antes congelava no «há 0 min» da última carga)
  const lido = desde(inbox.gerado_em, agora)
  const ninguem = soNinguemRoda(inbox)
  const [verNinguem, setVerNinguem] = useState(false)
  return (
    <section className="mb-6" aria-label={tituloEsperando(olhar)} data-testid="inbox-empresa">
      <SeletorVisaoNuvem />
      <h2 className="mb-1 text-lg font-semibold">
        {tituloEsperando(olhar)} <span className="text-sm font-normal text-muted">{c.total}</span>
      </h2>
      <p className="mb-3 text-sm text-muted" data-testid="empresa-contagem">
        {c.total} {c.total === 1 ? 'item espera' : 'itens esperam'} alguém: Alex {c[PESSOA_A]} + Sam {c[PESSOA_B]} + terceiros {c.terceiro}
        {!!inbox.sem_dono && ` · mais ${inbox.sem_dono} que ninguém roda (fora da conta)`}
        {lido.texto && ` · lido das fontes ${lido.texto}`}
      </p>
      {!inboxTemDono(inbox) && (
        <p className="mb-3 text-sm" style={{ color: 'var(--parada)' }} role="alert" data-testid="sem-dono-no-pc">
          O PC ainda não mandou de quem é cada item. Reinicie a tarefa SynkraAutopilot no PC do Alex.
        </p>
      )}
      {DONOS_DA_EMPRESA.map(({ dono, titulo }) => {
        const fatia = fatiaDoDono(inbox, dono)
        const n = c[dono as PessoaChave]
        const dela = calc?.porPessoa[dono as PessoaChave]
        const palavra = titulo
        return n === 0 ? (
          <div key={dono} className="mb-4" data-testid={`empresa-${dono}`}>
            <h3 className="text-base font-semibold">
              {titulo} <span className="text-sm font-normal text-muted">0</span>
            </h3>
            <p className="text-sm text-muted">Nada esperando {palavra} agora.</p>
          </div>
        ) : (
          <div key={dono} data-testid={`empresa-${dono}`}>
            <InboxLista
              inbox={fatia}
              olhar={olhar}
              palavra={palavra}
              titulo={titulo}
              nivel={3}
              pre={`${dono}-`}
              semContagemDeOutros
              total={n}
              processos={dela}
            />
          </div>
        )
      })}
      <ComTerceiros
        lista={juntarComTerceiros(inbox.com_terceiros, calc?.comTerceiros ?? [])}
        mostrarVazia
        detalhe={(t) => {
          const it = itensDoInbox(inbox).find((i) => i.projeto === t.projeto && i.item === t.item)
          return it ? <LinhaInbox it={it} olhar={olhar} /> : null
        }}
      />
      <ProcessosEmpresa />
      {ninguem.grupos.length > 0 && (
        <div className="mb-4">
          <button
            type="button"
            aria-pressed={verNinguem}
            onClick={() => setVerNinguem((v) => !v)}
            data-testid="empresa-ninguem-roda"
            className="inline-flex min-h-[44px] items-center text-xs text-accent hover:underline sm:min-h-0"
          >
            {verNinguem ? 'Esconder' : 'Mostrar'} o que ninguém roda ({inbox.sem_dono ?? 0}) — não espera ninguém
          </button>
          {verNinguem && ninguem.grupos.map((g) => <Grupo key={g.projeto} g={g} olhar={olhar} palavra="gente" />)}
        </div>
      )}
    </section>
  )
}

/** O bloco «Esperando …» do Início. Hub local: a lista do Alex, como sempre. Online: a de quem entrou (ou a escolhida no
 *  seletor), ou a «Empresa». */
export function InboxBlock() {
  const online = useAutopilotStore((s) => s.online)
  const inbox = useAutopilotStore((s) => s.inbox)
  const erro = useAutopilotStore((s) => s.erro)
  const olhar = ganchos.useOlhar()
  const calc = usePendenciasProcessos()
  const vista = useMemo(
    () => (inbox && olhar.ver !== 'empresa' ? inboxDaPessoa(inbox, olhar.ver) : inbox),
    [inbox, olhar.ver],
  )
  if (!online || !inbox || !vista) return erro ? <p className="mb-4 text-sm" style={{ color: 'var(--parada)' }}>{erro}</p> : null
  if (olhar.ver === 'empresa') return <InboxEmpresa inbox={inbox} olhar={olhar} />
  return (
    <>
      {olhar.nuvem && olhar.ver !== PESSOA_A && !inboxTemDono(inbox) ? (
        <p className="mb-4 text-sm" style={{ color: 'var(--parada)' }} role="alert" data-testid="sem-dono-no-pc">
          O PC ainda não mandou de quem é cada item, por isso esta lista não pode ser separada por pessoa. Reinicie a tarefa
          SynkraAutopilot no PC do Alex.
        </p>
      ) : (
        <InboxLista
          key={olhar.ver}
          inbox={vista}
          olhar={olhar}
          palavra={palavraDaVisao(olhar)}
          titulo={tituloEsperando(olhar)}
          comSeletor
          total={esperandoDaPessoa(inbox, olhar.ver, calc).total}
          processos={calc?.porPessoa[olhar.ver]}
        />
      )}
      <ComTerceiros lista={juntarComTerceiros(inbox.com_terceiros, calc?.comTerceiros ?? [])} />
    </>
  )
}

function Num({ n, cor }: { n: number; cor?: string }) {
  return (
    <td className="px-2 py-1.5 text-right tabular-nums" style={{ color: n ? cor : 'var(--color-muted)' }}>
      {n}
    </td>
  )
}

/** `semPausados` (o Início): pausado vive UMA vez, na prateleira «Pausados» (07.2) — aqui nem linha nem card. */
export function ContagensTabela({ semPausados = false }: { semPausados?: boolean } = {}) {
  const estado = useAutopilotStore((s) => s.estado)
  const inbox = useAutopilotStore((s) => s.inbox)
  const olhar = ganchos.useOlhar()
  if (!estado) return null
  // 08.5: online, «esperam você» é o da lista que a tela mostra (de quem entrou, do outro ou a soma da «Empresa»); a coluna do
  // Alex segue sendo a de sempre (`contagens.humano`). Hub local: sempre a de sempre.
  const porProjeto = new Map((inbox?.grupos ?? []).map((g) => [g.projeto, contarGrupo(g, true)]))
  const esperam = (p: ApProjeto): number => {
    if (!olhar.nuvem || olhar.ver === PESSOA_A) return p.contagens.humano
    const c = porProjeto.get(p.id)
    return !c ? 0 : olhar.ver === 'empresa' ? c.total : c[olhar.ver]
  }
  const linha = (p: ApProjeto) => (
    <tr key={p.id} className={`border-t border-border ${p.modo === 'pausado' ? 'opacity-50' : ''}`}>
      <td className="px-2 py-1.5">
        <Link to={`/a/${encodeURIComponent(p.id)}`} className="hover:text-accent">
          {p.id}
        </Link>
        {p.modo !== 'autonomo' && <span className="ml-1 text-xs text-muted">({p.modo})</span>}
        {p.erro && (
          <span className="ml-1 text-xs" style={{ color: 'var(--parada)' }} title={p.erro}>
            ⚠ sonda
          </span>
        )}
        <AvisoDeRitmo projeto={p.id} ritmo={p.ritmo} />
      </td>
      <Num n={esperam(p)} cor="var(--ator-humano)" />
      <td className="px-2 py-1.5 text-right text-xs">
        {p.rodando.length ? (
          <span style={{ color: 'var(--ator-ia)' }} title={p.rodando.map((r) => `${r.item}: ${r.acao}`).join('\n')}>
            {p.rodando.length} ▶ {p.rodando[0].acao}
          </span>
        ) : (
          <span className="tabular-nums text-muted">{p.contagens.ia + p.contagens.codigo}</span>
        )}
        {!!p.contagens.desconhecido && (
          <span className="ml-1 text-muted" title="a fonte (o painel) está fora e não há leitura anterior">
            (+{p.contagens.desconhecido} sem leitura)
          </span>
        )}
        {!!p.contagens.sem_dono && (
          <span className="ml-1 text-muted" title="etapas de IA/código que ninguém roda (projeto em «só observar»)">
            (+{p.contagens.sem_dono} ninguém roda)
          </span>
        )}
      </td>
      <Num n={p.contagens.parados} cor="var(--parada)" />
    </tr>
  )
  // Épico 05 · 05.5: projeto pausado sem loop (sem loop) não é linha de contagem: é card cinza
  const pausados = semPausados ? [] : estado.projetos.filter((p) => p.modo === 'pausado' && p.tipo === 'pausado')
  const ativos = estado.projetos.filter((p) => !pausados.includes(p) && !(semPausados && p.modo === 'pausado'))
  return (
    <>
      <Cartao className="mb-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="px-2 py-1 font-medium">Projeto</th>
              <th className="px-2 py-1 text-right font-medium">esperam {palavraDaVisao(olhar)}</th>
              <th className="px-2 py-1 text-right font-medium">com a máquina</th>
              <th className="px-2 py-1 text-right font-medium">parados</th>
            </tr>
          </thead>
          <tbody>{ativos.map(linha)}</tbody>
        </table>
        {ativos.some((p) => p.erro) && (
          <ul className="mt-2 space-y-1 text-xs" style={{ color: 'var(--parada)' }}>
            {ativos
              .filter((p) => p.erro)
              .map((p) => (
                <li key={p.id} data-testid={`sonda-erro-${p.id}`}>
                  ⚠ {p.id}: a leitura falhou — {p.erro}
                </li>
              ))}
          </ul>
        )}
      </Cartao>
      {pausados.length > 0 && (
        <div className="mb-6 grid gap-2 sm:grid-cols-2 xl:grid-cols-3" aria-label="Projetos pausados">
          {pausados.map((p) => (
            <CardPausado key={p.id} p={p} />
          ))}
        </div>
      )}
    </>
  )
}

/** O card cinza de um projeto pausado: por quê, desde quando e o doc que diz como retomar (só leitura). */
export function CardPausado({ p }: { p: Pick<ApProjeto, 'id' | 'nota' | 'doc_retomada' | 'inativo'> }) {
  return (
    <div
      className="rounded-[var(--radius-card)] border border-dashed border-border bg-surface-2 p-3 text-sm text-muted"
      data-testid={`pausado-${p.id}`}
    >
      <div className="flex items-center gap-2">
        <span className="font-semibold">{p.id}</span>
        <span className="ml-auto rounded bg-surface px-1.5 py-0.5 text-xs">⏸ pausado</span>
      </div>
      <p className="mt-1.5">{p.nota ?? p.inativo ?? 'Pausado.'}</p>
      {p.doc_retomada && (
        <p className="mt-1 text-xs">
          para retomar: <span className="font-mono">{p.doc_retomada}</span>
        </p>
      )}
    </div>
  )
}
