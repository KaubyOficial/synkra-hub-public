import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ApGrafo, ApNo } from '../../lib/autopilot.ts'
import {
  FRASE_GRAVADO,
  ROTULO_ESCOLHA,
  chaveDaLinha,
  donoPorExtenso,
  efetivoDoNo,
  fraseTrocado,
  indexarDonos,
  lerPrazo,
  modoDoNo,
  opcoesDoMenu,
  projetosDaTroca,
  validarPedido,
  type DonosUso,
  type Escolha,
} from '../../lib/donos.ts'
import { NOME_PESSOA, PESSOAS_CHAVES, type PessoaChave, PESSOA_A, PESSOA_B } from '../../lib/pessoa.ts'

interface Props {
  no: ApNo
  grafo: Pick<ApGrafo, 'projeto' | 'modo' | 'ramos'>
  /** os projetos do modelo `_fila` que têm esta etapa (vem do registro, via mapa global); vazio ou 1 = sem a escolha de escopo */
  canais: readonly string[]
  donos: DonosUso
  onFechar: () => void
}

/** A escolha que já vale hoje para a etapa (a que o menu abre marcada); null = nenhuma (etapa de máquina sem troca). */
function escolhaDeHoje(dono: string, escolha: Escolha | null): Escolha | null {
  if (escolha) return escolha
  if (dono === PESSOA_A || dono === PESSOA_B || dono === 'terceiro') return dono
  return null
}

/**
 * 09.2 — o menu da etapa: de quem é. Abre ao clicar na etapa (mapa em linha e coluna do celular). Alex · Sam ·
 * Terceirizado (com quem + prazo em dias) · Automático (só onde há o que disparar; senão uma linha explica por quê) ·
 * «Voltar ao padrão». Num canal do modelo `_fila` a troca pode valer para este canal ou para os 6 (uma linha por projeto).
 */
export function MenuDono({ no, grafo, canais, donos, onFechar }: Props) {
  const idTitulo = useId()
  const idQuem = useId()
  const idPrazo = useId()
  const idResp = useId()
  const primeiro = useRef<HTMLInputElement>(null)
  const linha = useMemo(() => indexarDonos(donos.linhas ?? []).get(chaveDaLinha(no.projeto, no.id)), [donos.linhas, no])
  const ef = useMemo(() => efetivoDoNo(no, linha), [no, linha])
  const modo = modoDoNo(grafo, no)
  const op = opcoesDoMenu(no, { linha: !!linha, modo, daemonPausado: donos.daemonPausado })
  const [escolha, setEscolha] = useState<Escolha | null>(() => escolhaDeHoje(ef.dono, ef.escolha))
  const [quem, setQuem] = useState(ef.quem)
  const [prazo, setPrazo] = useState(ef.prazo_dias === null ? '' : String(ef.prazo_dias))
  const [responsavel, setResponsavel] = useState<PessoaChave>(donos.eu)
  const [escopo, setEscopo] = useState<'este' | 'todos'>('este')
  const [fase, setFase] = useState<'livre' | 'gravando' | 'feito'>('livre')
  const [erro, setErro] = useState<string | null>(null)
  const escolhaDeCanais = canais.length > 1 && canais.includes(no.projeto)
  const projetos = projetosDaTroca(escopo, no.projeto, canais)

  useEffect(() => {
    primeiro.current?.focus()
  }, [])
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onFechar()
    }
    document.addEventListener('keydown', tecla)
    return () => document.removeEventListener('keydown', tecla)
  }, [onFechar])

  const prazoLido = lerPrazo(prazo)
  const pedido = escolha
    ? { projetos, etapa: no.id, dono: escolha, quem: escolha === 'terceiro' ? quem : null, prazo_dias: escolha === 'terceiro' ? prazoLido : null, responsavel }
    : null
  const recusa = pedido ? validarPedido(pedido) : null
  const ocupado = fase === 'gravando'

  async function salvar(e: React.FormEvent) {
    e.preventDefault()
    if (!pedido || recusa || ocupado) return
    setFase('gravando')
    setErro(null)
    const r = await donos.gravar(pedido)
    if (r.ok) setFase('feito')
    else {
      setFase('livre')
      setErro(r.motivo)
    }
  }

  async function voltar() {
    if (ocupado) return
    setFase('gravando')
    setErro(null)
    const r = await donos.voltarAoPadrao(projetos, no.id)
    if (r.ok) setFase('feito')
    else {
      setFase('livre')
      setErro(r.motivo)
    }
  }

  const trocado = fraseTrocado(ef, donos.nomes)
  const radio = 'flex min-h-[44px] items-center gap-2 rounded-lg border border-border px-3 text-sm sm:min-h-0 sm:py-1.5'
  const campo = 'min-h-[44px] w-full rounded-lg border border-border bg-surface px-2 text-sm text-text sm:min-h-0 sm:py-1'

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-end bg-black/40 sm:place-items-center"
      data-testid="menu-dono-fundo"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onFechar()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        data-testid="menu-dono"
        data-etapa={no.id}
        className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl border border-border bg-bg p-4 shadow-[var(--shadow)] sm:max-w-md sm:rounded-2xl"
      >
        <h2 id={idTitulo} className="text-base font-semibold">
          De quem é «{no.rotulo}»?
        </h2>
        <p className="mt-0.5 text-xs text-muted">
          {no.projeto} · <span className="font-mono">{no.id}</span>
        </p>

        <p className="mt-3 text-sm" data-testid="menu-dono-atual">
          Dono agora: <strong>{donoPorExtenso(ef, no)}</strong>
          {ef.trocado && (
            <span className="text-muted" data-testid="menu-dono-trocado">
              {' '}
              · {trocado}
            </span>
          )}
        </p>
        {linha && !ef.trocado && ef.invalido && (
          <p className="mt-1 text-xs" style={{ color: 'var(--parada)' }} data-testid="menu-troca-invalida">
            Há uma troca gravada que não vale ({ef.invalido}); vale o padrão do registro.
          </p>
        )}

        {op.semDono ? (
          <p className="mt-3 text-sm text-muted" data-testid="menu-sem-dono">
            Esta é uma etapa final: ninguém espera nela, então não tem dono para trocar.
          </p>
        ) : (
          <form onSubmit={salvar} className="mt-3 space-y-3">
            <fieldset className="space-y-1.5" disabled={ocupado}>
              <legend className="mb-1 text-xs font-semibold text-muted">Passar a etapa para</legend>
              {op.escolhas.map((c, i) => (
                <label key={c} className={radio} data-testid={`menu-escolha-${c}`}>
                  <input
                    ref={i === 0 ? primeiro : undefined}
                    type="radio"
                    name="dono"
                    value={c}
                    checked={escolha === c}
                    onChange={() => setEscolha(c)}
                  />
                  <span>
                    {ROTULO_ESCOLHA[c]}
                    {c === 'auto' && <span className="text-xs text-muted"> (roda sozinho)</span>}
                  </span>
                </label>
              ))}
              {op.porQueSemAuto && (
                <p className="text-xs text-muted" data-testid="menu-sem-auto">
                  {op.porQueSemAuto}
                </p>
              )}
              {escolha === 'auto' && op.avisoAuto && (
                <p className="text-xs" style={{ color: 'var(--parada)' }} data-testid="menu-aviso-auto">
                  {op.avisoAuto}
                </p>
              )}
            </fieldset>

            {escolha === 'terceiro' && (
              <div className="space-y-2" data-testid="menu-terceiro">
                <div>
                  <label htmlFor={idQuem} className="text-xs font-semibold text-muted">
                    Com quem
                  </label>
                  <input
                    id={idQuem}
                    value={quem}
                    maxLength={200}
                    onChange={(e) => setQuem(e.target.value)}
                    placeholder="nome da pessoa ou da empresa"
                    className={campo}
                    disabled={ocupado}
                  />
                </div>
                <div>
                  <label htmlFor={idPrazo} className="text-xs font-semibold text-muted">
                    Prazo em dias
                  </label>
                  <input
                    id={idPrazo}
                    inputMode="numeric"
                    value={prazo}
                    onChange={(e) => setPrazo(e.target.value)}
                    placeholder="vazio = sem cobrança"
                    className={campo}
                    disabled={ocupado}
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor={idResp} className="text-xs font-semibold text-muted">
                Quem está trocando
              </label>
              <div>
                <select
                  id={idResp}
                  value={responsavel}
                  onChange={(e) => setResponsavel(e.target.value as PessoaChave)}
                  className={`${campo} mt-0.5`}
                  disabled={ocupado}
                  data-testid="menu-responsavel"
                >
                  {PESSOAS_CHAVES.map((p) => (
                    <option key={p} value={p}>
                      {NOME_PESSOA[p]}
                    </option>
                  ))}
                </select>
              </div>
              <p className="mt-0.5 text-[11px] text-muted">Quem cobra o terceiro e recebe o aviso se o automático parar.</p>
            </div>

            {escolhaDeCanais && (
              <fieldset className="space-y-1.5" disabled={ocupado} data-testid="menu-escopo">
                <legend className="mb-1 text-xs font-semibold text-muted">Vale para</legend>
                <label className={radio}>
                  <input type="radio" name="escopo" checked={escopo === 'este'} onChange={() => setEscopo('este')} />
                  só este canal ({no.projeto})
                </label>
                <label className={radio}>
                  <input type="radio" name="escopo" checked={escopo === 'todos'} onChange={() => setEscopo('todos')} />
                  os {canais.length} canais
                </label>
              </fieldset>
            )}

            {erro && (
              <p role="alert" className="text-sm" style={{ color: 'var(--parada)' }} data-testid="menu-erro">
                {erro}
              </p>
            )}
            {!erro && recusa && (
              <p className="text-xs text-muted" data-testid="menu-recusa">
                {recusa}
              </p>
            )}
            {fase === 'feito' && (
              <p role="status" className="text-sm" data-testid="menu-gravado">
                {FRASE_GRAVADO}
              </p>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="submit"
                disabled={!pedido || !!recusa || ocupado || fase === 'feito'}
                className="min-h-[44px] rounded-lg bg-accent px-4 text-sm font-semibold text-white disabled:opacity-50 sm:min-h-0 sm:py-1.5"
                data-testid="menu-salvar"
              >
                {ocupado ? 'Gravando…' : 'Salvar'}
              </button>
              <button
                type="button"
                onClick={voltar}
                disabled={!op.podeVoltar || ocupado || fase === 'feito'}
                title={op.podeVoltar ? 'Apaga a troca e vale o que o registro diz' : 'Já está no padrão do registro'}
                className="min-h-[44px] rounded-lg border border-border px-3 text-sm disabled:opacity-50 sm:min-h-0 sm:py-1.5"
                data-testid="menu-padrao"
              >
                Voltar ao padrão
              </button>
              <button
                type="button"
                onClick={onFechar}
                className="min-h-[44px] rounded-lg px-3 text-sm text-muted hover:text-text sm:min-h-0 sm:py-1.5"
                data-testid="menu-fechar"
              >
                {fase === 'feito' ? 'Fechar' : 'Cancelar'}
              </button>
            </div>
          </form>
        )}

        {op.semDono && (
          <div className="mt-3">
            <button type="button" onClick={onFechar} className="min-h-[44px] rounded-lg border border-border px-3 text-sm sm:min-h-0 sm:py-1.5">
              Fechar
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
