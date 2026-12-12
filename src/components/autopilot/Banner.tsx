import { useState } from 'react'
import { useAutopilotStore } from '../../store/useAutopilotStore.ts'
import { desde } from '../../lib/autopilot.ts'

/** A faixa do autopilot: API fora do ar, senha, daemon parado ou pausado. Nada quando está tudo no ar. */
export function AutopilotBanner() {
  const online = useAutopilotStore((s) => s.online)
  const precisaSenha = useAutopilotStore((s) => s.precisaSenha)
  const health = useAutopilotStore((s) => s.health)
  const entrar = useAutopilotStore((s) => s.entrar)
  const [senha, setSenha] = useState('')
  const [errada, setErrada] = useState(false)

  if (online === null) return null
  if (online === false) {
    return (
      <Faixa cor="var(--color-st-needs)" role="status">
        A API do autopilot está fora do ar — o “Esperando você” não aparece. Suba tudo pelo atalho do Synkra Hub
        (ou <code>npm run hub</code>).
      </Faixa>
    )
  }
  if (precisaSenha) {
    return (
      <Faixa cor="var(--color-accent)" role="form">
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={async (e) => {
            e.preventDefault()
            const ok = await entrar(senha)
            setErrada(!ok)
            if (ok) setSenha('')
          }}
        >
          <span>🔒 Senha do hub:</span>
          <input
            type="password"
            aria-label="Senha do hub"
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
            className="min-h-[44px] rounded-lg border border-border bg-surface px-2 text-sm sm:min-h-0 sm:py-1"
          />
          <button type="submit" className="min-h-[44px] rounded-lg bg-accent px-3 text-sm text-white sm:min-h-0 sm:py-1">
            Entrar
          </button>
          {errada && <span style={{ color: 'var(--parada)' }}>senha errada</span>}
        </form>
      </Faixa>
    )
  }
  const d = health?.daemon
  if (d && !d.vivo) {
    const ult = desde(d.ultimo_tick)
    return (
      <Faixa cor="var(--color-st-wip)" role="status">
        ⚠️ O daemon do autopilot está parado{ult.texto ? ` desde ${ult.hora} (${ult.texto})` : ''}: nada roda sozinho até
        a tarefa <code>SynkraAutopilot</code> voltar.
      </Faixa>
    )
  }
  if (d?.pausado) {
    return (
      <Faixa cor="var(--color-st-needs)" role="status">
        ⏸ Daemon pausado{d.pausado_por ? ` (${d.pausado_por})` : ''}: o autopilot não começa nada sozinho, mas o que você clicar no site ou no painel roda.
        {d.donos_aviso ? ` ${d.donos_aviso}.` : ''}
      </Faixa>
    )
  }
  if (d?.donos_aviso) {
    return (
      <Faixa cor="var(--color-st-needs)" role="status">
        ⚠️ {d.donos_aviso}: a pendência de uma etapa que mudou de dono pode estar com a pessoa antiga até a rede voltar.
      </Faixa>
    )
  }
  return null
}

function Faixa({ cor, children, role }: { cor: string; children: React.ReactNode; role: string }) {
  return (
    <div
      role={role}
      className="flex items-center gap-2 px-4 py-1.5 text-xs"
      style={{ background: `color-mix(in srgb, ${cor} 18%, var(--bg))` }}
    >
      {children}
    </div>
  )
}
