import { useId, useState, type FormEvent } from 'react'
import { NOME_PESSOA, PESSOAS_CHAVES } from '../../lib/pessoa.ts'
import {
  CADENCIAS,
  DONOS_PROCESSO,
  ROTULO_DONO_PROCESSO,
  donoEhGente,
  NOME_DIA_DA_SEMANA,
  ROTULO_CADENCIA,
  areasDe,
  camposDoForm,
  validarProcesso,
  type FormProcesso,
  type LinhaProcesso,
  type ProcessosUso,
} from '../../lib/processos.ts'
import { BOTAO, BOTAO_PRINCIPAL } from './FeitoBotao.tsx'

const CAMPO = 'min-h-[44px] w-full rounded-lg border border-border bg-surface px-2 text-sm text-text sm:min-h-0 sm:py-1'
const ROTULO = 'text-xs font-semibold text-muted'

/**
 * Criar ou editar um processo (09.5). As regras são as do banco (`validarProcesso` espelha os CHECKs): a frase de erro sai
 * antes de gravar. Quem e quando o banco carimba. Celular: abre de baixo, com campos de 44 px.
 */
export function FormularioProcesso({
  uso,
  existentes,
  inicial,
  editando,
  onFechar,
}: {
  uso: Pick<ProcessosUso, 'criar' | 'mudar'>
  existentes: readonly LinhaProcesso[]
  inicial: FormProcesso
  /** o processo que está sendo editado (null = novo) */
  editando: LinhaProcesso | null
  onFechar: () => void
}) {
  const id = useId()
  const [f, setF] = useState<FormProcesso>(inicial)
  const [erro, setErro] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const mudar = <K extends keyof FormProcesso>(k: K, v: FormProcesso[K]) => setF((x) => ({ ...x, [k]: v }))
  const pessoa = donoEhGente(f.dono)

  async function salvar(e: FormEvent) {
    e.preventDefault()
    if (ocupado) return
    const campos = camposDoForm(f, editando?.ativo ?? true)
    const recusa = validarProcesso(campos, existentes, editando?.id ?? null)
    if (recusa) return setErro(recusa)
    setErro(null)
    setOcupado(true)
    const r = editando ? await uso.mudar(editando.id, campos) : await uso.criar(campos)
    setOcupado(false)
    if (r.ok) onFechar()
    else setErro(r.motivo)
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-end bg-black/40 sm:place-items-center"
      data-testid="form-processo-fundo"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onFechar()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        data-testid="form-processo"
        className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl border border-border bg-bg p-4 shadow-[var(--shadow)] sm:max-w-lg sm:rounded-2xl"
      >
        <h2 id={`${id}-t`} className="text-base font-semibold">
          {editando ? 'Editar processo' : 'Novo processo'}
        </h2>
        <form onSubmit={salvar} className="mt-3 space-y-3" noValidate>
          <fieldset disabled={ocupado} className="space-y-3">
            <div>
              <label htmlFor={`${id}-area`} className={ROTULO}>
                Área
              </label>
              <input
                id={`${id}-area`}
                list={`${id}-areas`}
                value={f.area}
                maxLength={80}
                onChange={(e) => mudar('area', e.target.value)}
                className={CAMPO}
                placeholder="Financeiro, Gestão, Máquina…"
                data-testid="proc-area"
              />
              <datalist id={`${id}-areas`}>
                {areasDe(existentes).map((a) => (
                  <option key={a} value={a} />
                ))}
              </datalist>
            </div>
            <div>
              <label htmlFor={`${id}-nome`} className={ROTULO}>
                Nome do processo
              </label>
              <input
                id={`${id}-nome`}
                value={f.nome}
                maxLength={200}
                onChange={(e) => mudar('nome', e.target.value)}
                className={CAMPO}
                data-testid="proc-nome"
              />
            </div>
            <div>
              <label htmlFor={`${id}-instrucao`} className={ROTULO}>
                O que fazer (opcional)
              </label>
              <textarea
                id={`${id}-instrucao`}
                value={f.instrucao}
                maxLength={4000}
                rows={3}
                onChange={(e) => mudar('instrucao', e.target.value)}
                className={`${CAMPO} sm:py-1`}
                data-testid="proc-instrucao"
              />
            </div>
            <div>
              <label htmlFor={`${id}-link`} className={ROTULO}>
                Link (opcional)
              </label>
              <input
                id={`${id}-link`}
                value={f.link}
                onChange={(e) => mudar('link', e.target.value)}
                className={CAMPO}
                placeholder="https://…"
                inputMode="url"
                data-testid="proc-link"
              />
            </div>
            <div>
              <label htmlFor={`${id}-dono`} className={ROTULO}>
                Dono
              </label>
              <select id={`${id}-dono`} value={f.dono} onChange={(e) => mudar('dono', e.target.value as FormProcesso['dono'])} className={CAMPO} data-testid="proc-dono">
                {DONOS_PROCESSO.map((d) => (
                  <option key={d} value={d}>
                    {ROTULO_DONO_PROCESSO[d]}
                    {d === 'auto' ? ' (roda sozinho)' : ''}
                  </option>
                ))}
              </select>
            </div>
            {f.dono === 'terceiro' && (
              <div>
                <label htmlFor={`${id}-quem`} className={ROTULO}>
                  Com quem
                </label>
                <input
                  id={`${id}-quem`}
                  value={f.quem}
                  maxLength={200}
                  onChange={(e) => mudar('quem', e.target.value)}
                  className={CAMPO}
                  placeholder="o nome da pessoa ou da empresa"
                  data-testid="proc-quem"
                />
              </div>
            )}
            {!pessoa && (
              <div>
                <label htmlFor={`${id}-resp`} className={ROTULO}>
                  {f.dono === 'terceiro' ? 'Quem cobra' : 'Quem recebe o aviso se parar'}
                </label>
                <select
                  id={`${id}-resp`}
                  value={f.responsavel}
                  onChange={(e) => mudar('responsavel', e.target.value as FormProcesso['responsavel'])}
                  className={CAMPO}
                  data-testid="proc-responsavel"
                >
                  {PESSOAS_CHAVES.map((p) => (
                    <option key={p} value={p}>
                      {NOME_PESSOA[p]}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label htmlFor={`${id}-cad`} className={ROTULO}>
                Cadência
              </label>
              <select
                id={`${id}-cad`}
                value={f.cadencia}
                onChange={(e) => mudar('cadencia', e.target.value as FormProcesso['cadencia'])}
                className={CAMPO}
                data-testid="proc-cadencia"
              >
                {CADENCIAS.map((c) => (
                  <option key={c} value={c}>
                    {ROTULO_CADENCIA[c]}
                  </option>
                ))}
              </select>
            </div>
            {f.cadencia === 'semanal' && (
              <div>
                <label htmlFor={`${id}-dia-sem`} className={ROTULO}>
                  Dia da semana
                </label>
                <select id={`${id}-dia-sem`} value={f.dia} onChange={(e) => mudar('dia', e.target.value)} className={CAMPO} data-testid="proc-dia-semana">
                  {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                    <option key={n} value={String(n)}>
                      {NOME_DIA_DA_SEMANA(n)}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {f.cadencia === 'mensal' && (
              <div>
                <label htmlFor={`${id}-dia-mes`} className={ROTULO}>
                  Dia do mês
                </label>
                <input
                  id={`${id}-dia-mes`}
                  type="number"
                  min={1}
                  max={31}
                  inputMode="numeric"
                  value={f.dia}
                  onChange={(e) => mudar('dia', e.target.value)}
                  className={CAMPO}
                  data-testid="proc-dia-mes"
                />
                <p className="mt-0.5 text-[11px] text-muted">Mês mais curto vence no último dia dele.</p>
              </div>
            )}
            {f.cadencia === 'avulsa' && (
              <div>
                <label htmlFor={`${id}-prazo`} className={ROTULO}>
                  Até quando
                </label>
                <input
                  id={`${id}-prazo`}
                  type="date"
                  value={f.prazo}
                  onChange={(e) => mudar('prazo', e.target.value)}
                  className={CAMPO}
                  data-testid="proc-prazo"
                />
              </div>
            )}
          </fieldset>
          {erro && (
            <p role="alert" className="text-sm" style={{ color: 'var(--parada)' }} data-testid="proc-erro">
              {erro}
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="submit" disabled={ocupado} className={BOTAO_PRINCIPAL} data-testid="proc-salvar">
              {ocupado ? 'Gravando…' : 'Salvar'}
            </button>
            <button type="button" onClick={onFechar} className={BOTAO} data-testid="proc-cancelar">
              Cancelar
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
