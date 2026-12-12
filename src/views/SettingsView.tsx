import { Suspense, lazy } from 'react'
import { MODO_NUVEM } from '../lib/modo.ts'
import { useHubStore } from '../store/useHubStore.ts'
import { useLocalStore } from '../store/useLocalStore.ts'
import { AjustesAutopilot } from '../components/autopilot/AjustesAutopilot.tsx'

/** Modo nuvem: quem está logado + «Sair». Import dinâmico: o hub local não leva isto. */
const CartaoConta = MODO_NUVEM ? lazy(() => import('../nuvem/Conta.tsx')) : null

export default function SettingsView() {
  const data = useHubStore((s) => s.data)
  const apiAvailable = useHubStore((s) => s.apiAvailable)
  const { theme, setTheme, density, setDensity, defaultView, setDefaultView } = useLocalStore()

  const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <div className="flex items-center justify-between border-b border-border py-3 last:border-0">
      <span className="text-sm">{label}</span>
      {children}
    </div>
  )

  return (
    <div className="mx-auto max-w-xl px-5 py-6">
      <h1 className="mb-5 text-xl font-bold">Configurações</h1>

      <div className="rounded-[var(--radius-card)] border border-border bg-surface p-4">
        <Row label="Tema">
          <select
            value={theme}
            onChange={(e) => setTheme(e.target.value as 'dark' | 'light')}
            className="rounded-lg border border-border bg-surface px-2 py-1 text-sm"
          >
            <option value="dark">Escuro</option>
            <option value="light">Claro</option>
          </select>
        </Row>
        <Row label="Densidade do grid">
          <select
            value={density}
            onChange={(e) => setDensity(e.target.value as 'comfortable' | 'compact')}
            className="rounded-lg border border-border bg-surface px-2 py-1 text-sm"
          >
            <option value="comfortable">Confortável</option>
            <option value="compact">Compacto</option>
          </select>
        </Row>
        <Row label="View inicial">
          <select
            value={defaultView}
            onChange={(e) => setDefaultView(e.target.value as '/' | '/board' | '/links')}
            className="rounded-lg border border-border bg-surface px-2 py-1 text-sm"
          >
            <option value="/">Início</option>
            <option value="/board">Board</option>
            <option value="/links">Links</option>
          </select>
        </Row>
      </div>

      <AjustesAutopilot />

      {CartaoConta && (
        <Suspense fallback={null}>
          <CartaoConta />
        </Suspense>
      )}

      {MODO_NUVEM ? (
        <div className="mt-6 rounded-[var(--radius-card)] border border-border bg-surface p-4 text-sm">
          <h2 className="mb-2 font-semibold">Fonte de dados</h2>
          <p className="text-muted">
            Tudo o que você vê foi lido no PC do Alex e enviado para a nuvem. A hora da última leitura aparece na faixa do
            topo quando o PC está desligado ou sem internet.
          </p>
          <p className="mt-2 text-muted">Os pedidos que você faz aqui esperam o PC executar (em geral até 1 minuto).</p>
        </div>
      ) : (
      <div className="mt-6 rounded-[var(--radius-card)] border border-border bg-surface p-4 text-sm">
        <h2 className="mb-2 font-semibold">Fonte de dados</h2>
        <p className="text-muted">
          Diretório de memória:
          <br />
          <code className="break-all text-xs">{data.memoryDir}</code>
        </p>
        <p className="mt-2 text-muted">
          Última sincronização: {new Date(data.generatedAt).toLocaleString('pt-BR')}
        </p>
        <p className="mt-2">
          Write-back:{' '}
          <span style={{ color: apiAvailable ? 'var(--color-st-active)' : 'var(--color-st-needs)' }}>
            {apiAvailable ? 'ativo' : 'inativo (read-only)'}
          </span>
        </p>
        <p className="mt-3 text-xs text-muted">
          Os dados vêm dos arquivos <code>memory/*.md</code> (fonte da verdade). Rode <code>npm run sync</code> para
          regenerar, ou <code>npm run hub</code> para sync-watch + write-back + UI juntos.
        </p>
      </div>
      )}
    </div>
  )
}
