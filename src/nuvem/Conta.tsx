import { useNuvemStore } from '../store/useNuvemStore.ts'

/** Na barra do alto: o nome de quem entrou e o botão «Sair» (apaga a leitura da memória do aparelho). */
export function BotaoSair() {
  const pessoa = useNuvemStore((s) => s.pessoa)
  const sair = useNuvemStore((s) => s.sair)
  return (
    <div className="flex shrink-0 items-center gap-1">
      {pessoa && (
        <span className="hidden text-xs text-muted md:inline" data-testid="pessoa-logada">
          {pessoa.nome}
        </span>
      )}
      <button
        type="button"
        onClick={() => void sair()}
        className="min-h-[44px] rounded-lg px-2 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-text sm:min-h-0 sm:py-1.5"
      >
        Sair
      </button>
    </div>
  )
}

/** Em Configurações (modo nuvem): quem está logado. */
export default function CartaoConta() {
  const pessoa = useNuvemStore((s) => s.pessoa)
  const email = useNuvemStore((s) => s.email)
  const sair = useNuvemStore((s) => s.sair)
  return (
    <div className="mt-6 rounded-[var(--radius-card)] border border-border bg-surface p-4 text-sm" aria-label="Sua conta">
      <h2 className="mb-2 font-semibold">Sua conta</h2>
      <p className="text-muted">
        Você entrou como <strong className="text-text">{pessoa?.nome ?? '—'}</strong>
        {email ? ` (${email})` : ''}.
      </p>
      <button
        type="button"
        onClick={() => void sair()}
        className="mt-3 min-h-[44px] rounded-lg border border-border px-3 hover:bg-surface-2 sm:min-h-0 sm:py-1.5"
      >
        Sair desta conta
      </button>
      <p className="mt-2 text-xs text-muted">Ao sair, tudo o que foi carregado some da memória deste aparelho.</p>
    </div>
  )
}
