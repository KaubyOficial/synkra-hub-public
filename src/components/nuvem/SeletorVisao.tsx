import { useAutopilotStore } from '../../store/useAutopilotStore.ts'
import { useNuvemStore } from '../../store/useNuvemStore.ts'
import { ganchos } from '../../lib/nuvem/ganchos.ts'
import { useVisaoStore } from '../../lib/nuvem/visaoStore.ts'
import { NOME_PESSOA, NOME_VISAO, VISOES, type Visao, PESSOA_A, PESSOA_B } from '../../lib/pessoa.ts'
import { esperandoDaEmpresa } from '../../lib/processos.ts'
import { usePendenciasProcessos } from '../../lib/usePendenciasProcessos.ts'

/**
 * 08.5 — «Alex | Sam | Empresa» no alto do Início (só online). A tela abre na lista de quem entrou; a escolha fica
 * lembrada neste aparelho, mas um login novo começa de novo na lista da própria pessoa. Os números do botão são os mesmos
 * da lista: a «Empresa» é a soma das duas pessoas + os terceiros.
 */
export function SeletorVisao() {
  const olhar = ganchos.useOlhar()
  const pessoa = useNuvemStore((s) => s.pessoa)
  const inbox = useAutopilotStore((s) => s.inbox)
  const escolher = useVisaoStore((s) => s.escolher)
  const calc = usePendenciasProcessos()
  const c = inbox ? esperandoDaEmpresa(inbox, calc) : null // a produção + os processos
  const n = (v: Visao) => (c ? (v === 'empresa' ? c.total : c[v]) : null)
  return (
    <div className="mb-2" data-testid="seletor-visao">
      <div role="group" aria-label="De quem é a lista" className="inline-flex overflow-hidden rounded-lg border border-border">
        {VISOES.map((v) => {
          const ativo = olhar.ver === v
          return (
            <button
              key={v}
              type="button"
              aria-pressed={ativo}
              data-testid={`visao-${v}`}
              onClick={() => pessoa && escolher(pessoa.id, v)}
              className={`min-h-[44px] px-3 text-sm sm:min-h-0 sm:py-1.5 ${
                ativo ? 'bg-accent font-semibold text-white' : 'bg-surface text-text hover:bg-surface-2'
              }`}
            >
              {NOME_VISAO[v]}
              {n(v) !== null && <span className={`ml-1.5 text-xs tabular-nums ${ativo ? 'text-white/80' : 'text-muted'}`}>{n(v)}</span>}
            </button>
          )
        })}
      </div>
      {olhar.eu === null && (
        <p className="mt-1 text-xs text-muted" data-testid="visao-sem-par">
          Não achei o seu nome entre {NOME_PESSOA[PESSOA_A]} e {NOME_PESSOA[PESSOA_B]}: abri na «Empresa». Escolha de quem é a lista.
        </p>
      )}
    </div>
  )
}
