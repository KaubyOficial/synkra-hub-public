import { useHubStore } from '../store/useHubStore.ts'

export function StaleBanner() {
  const stale = useHubStore((s) => s.stale)
  const apiAvailable = useHubStore((s) => s.apiAvailable)
  const refresh = useHubStore((s) => s.refresh)
  if (!stale) return null
  return (
    <div
      className="flex items-center gap-2 px-4 py-1.5 text-xs"
      style={{ background: 'color-mix(in srgb, var(--color-st-wip) 18%, var(--bg))' }}
      role="status"
    >
      <span>⚠️ Os arquivos de memória mudaram depois desta sincronização.</span>
      {apiAvailable ? (
        <button onClick={refresh} className="font-medium underline">
          Recarregar
        </button>
      ) : (
        <span className="text-muted">Rode <code>npm run sync</code> para atualizar.</span>
      )}
    </div>
  )
}
