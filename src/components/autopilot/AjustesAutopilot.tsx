import { useEffect, useState } from 'react'
import { useAutopilotStore } from '../../store/useAutopilotStore.ts'
import { ap, desde, type ApConfig } from '../../lib/autopilot.ts'
import { MODO_NUVEM } from '../../lib/modo.ts'
import { ganchos } from '../../lib/nuvem/ganchos.ts'
import { estaAberto, rotuloStatus, terminouRecente } from '../../lib/nuvem/pedidos.ts'
import { SoNoPc } from '../nuvem/SoNoPc.tsx'

const ROTULO_MODO: Record<string, string> = { autonomo: 'autônomo', observar: 'só observar', pausado: 'pausado' }

/** 03.7 — modo por projeto, tick, pausar/retomar o daemon. Grava no `_global.yaml` (só a linha que mudou) e no
 *  `controle.json` do daemon, pela API. A senha só aparece como ligada/desligada: o valor fica no `.env`. */
export function AjustesAutopilot() {
  const online = useAutopilotStore((s) => s.online)
  const health = useAutopilotStore((s) => s.health)
  const recarregar = useAutopilotStore((s) => s.recarregar)
  const [cfg, setCfg] = useState<ApConfig | null>(null)
  const [tick, setTick] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null)
  // Modo nuvem: pausar/retomar e o modo de cada projeto viram pedido na fila. O que a pessoa escolheu fica
  // na tela até o PC executar (`otim`); se o pedido der erro, volta ao valor que está no PC.
  const pedidos = ganchos.usePedidos()
  const [otim, setOtim] = useState<{ pausado?: boolean; modos?: Record<string, string> }>({})
  const doConfig = MODO_NUVEM ? pedidos.filter((c) => c.tipo === 'hub' && c.nome === 'config') : []
  const ultimoConfig = doConfig[doConfig.length - 1]
  const configAberto = !!ultimoConfig && estaAberto(ultimoConfig)
  const refresco = MODO_NUVEM ? health : null

  useEffect(() => {
    if (!MODO_NUVEM || !ultimoConfig) return
    if (ultimoConfig.status === 'erro') setOtim({})
    if (ultimoConfig.status === 'feito') {
      const t = setTimeout(() => setOtim({}), 3 * 60_000) // a leitura nova não veio: vale o que está no PC
      return () => clearTimeout(t)
    }
  }, [ultimoConfig?.id, ultimoConfig?.status])

  useEffect(() => {
    if (!online) return
    ap.config().then(
      (c) => {
        setCfg(c)
        setTick(String(c.tick_segundos ?? ''))
      },
      (e) => setMsg({ ok: false, texto: e instanceof Error ? e.message : String(e) }),
    )
  }, [online, refresco])

  async function salvar(mud: { modos?: Record<string, string>; tick_segundos?: number; pausado?: boolean }) {
    setMsg(null)
    try {
      const c = await ap.salvarConfig(mud)
      if (MODO_NUVEM) {
        // entrou na fila: o andamento aparece abaixo («na fila» → «feito»)
        setOtim((o) => ({
          pausado: mud.pausado ?? o.pausado,
          modos: mud.modos ? { ...o.modos, ...mud.modos } : o.modos,
        }))
        return
      }
      setCfg(c)
      setTick(String(c.tick_segundos ?? ''))
      setMsg({ ok: true, texto: c.mudou?.length ? `salvo: ${c.mudou.join(', ')}` : 'nada mudou' })
      recarregar()
    } catch (e) {
      setMsg({ ok: false, texto: e instanceof Error ? e.message : String(e) })
    }
  }

  if (online === false) {
    return (
      <div className="mt-6 rounded-[var(--radius-card)] border border-border bg-surface p-4 text-sm text-muted">
        <h2 className="mb-1 font-semibold text-text">Autopilot</h2>
        {MODO_NUVEM ? 'A leitura do PC ainda não chegou.' : 'A API do autopilot (porta 5296) está fora do ar.'}
      </div>
    )
  }
  if (!cfg) return null
  const d = health?.daemon
  const ult = desde(d?.ultimo_tick)
  const pausadoVisto = otim.pausado ?? cfg.pausado
  return (
    <div className="mt-6 rounded-[var(--radius-card)] border border-border bg-surface p-4 text-sm" aria-label="Autopilot">
      <h2 className="mb-2 font-semibold">Autopilot</h2>
      <p className="text-muted">
        {MODO_NUVEM ? 'PC do Alex:' : 'Daemon:'}{' '}
        <span style={{ color: d?.vivo ? 'var(--color-st-active)' : 'var(--parada)' }}>
          {MODO_NUVEM ? (d?.vivo ? 'ligado' : 'desligado ou sem internet') : d?.vivo ? `no ar (pid ${d.pid ?? '?'})` : 'parado'}
        </span>
        {ult.texto && ` · ${MODO_NUVEM ? 'última leitura' : 'último ciclo'} ${ult.texto}`} · {pausadoVisto ? '⏸ pausado' : '▶ disparando'}
      </p>
      {d?.vivo && d.ram_mb?.ws != null && (
        <p className="text-xs text-muted" data-testid="daemon-ram">
          Memória do daemon: {Math.round(d.ram_mb.ws)} MB
          {d.ram_mb.pico_ws != null && ` (pico ${Math.round(d.ram_mb.pico_ws)} MB)`}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void salvar({ pausado: !pausadoVisto })}
          disabled={configAberto}
          className="min-h-[44px] rounded-lg border border-border px-3 disabled:opacity-50 sm:min-h-0 sm:py-1"
        >
          {pausadoVisto ? '▶ Retomar o daemon' : '⏸ Pausar o daemon'}
        </button>
        {MODO_NUVEM ? (
          <SoNoPc>o tempo entre os ciclos ({cfg.tick_segundos ?? '?'} s) só muda no computador do Alex</SoNoPc>
        ) : (
          <>
            <label className="flex items-center gap-1 text-xs text-muted">
              ciclo a cada
              <input
                aria-label="Segundos entre ciclos"
                type="number"
                min={10}
                max={3600}
                value={tick}
                onChange={(e) => setTick(e.target.value)}
                className="w-20 rounded-lg border border-border bg-surface px-2 py-1 text-sm text-text"
              />
              s
            </label>
            <button
              type="button"
              onClick={() => void salvar({ tick_segundos: Number(tick) })}
              className="min-h-[44px] rounded-lg border border-border px-3 text-xs sm:min-h-0 sm:py-1"
            >
              salvar ciclo
            </button>
          </>
        )}
      </div>

      <table className="mt-3 w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-muted">
            <th className="py-1 font-medium">Projeto</th>
            <th className="py-1 font-medium">Modo</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(cfg.modos).map(([p, m]) => (
            <tr key={p} className="border-t border-border">
              <td className="py-1.5">{p}</td>
              <td className="py-1.5">
                <select
                  aria-label={`Modo de ${p}`}
                  value={otim.modos?.[p] ?? m}
                  disabled={configAberto}
                  onChange={(e) => void salvar({ modos: { [p]: e.target.value } })}
                  className="min-h-[44px] rounded-lg border border-border bg-surface px-2 text-sm disabled:opacity-50 sm:min-h-0 sm:py-1"
                >
                  {cfg.modos_validos.map((v) => (
                    <option key={v} value={v}>{ROTULO_MODO[v] ?? v}</option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!MODO_NUVEM && (
        <p className="mt-3 text-xs text-muted">
          Senha da API: {cfg.senha_ligada ? 'ligada (SYNKRA_TOKEN no .env do hub)' : 'desligada — a API só atende esta máquina'}.
        </p>
      )}
      {MODO_NUVEM && (
        <div role="status" aria-live="polite" className="mt-3 text-xs" data-testid="pedido-config">
          {ultimoConfig && terminouRecente(ultimoConfig) ? (
            <p style={{ color: ultimoConfig.status === 'erro' ? 'var(--parada)' : undefined }}>
              Pedido de ajuste: <strong>{rotuloStatus(ultimoConfig)}</strong>
              {ultimoConfig.status === 'pendente' && ' — o PC do Alex executa em até 1 minuto.'}
            </p>
          ) : (
            <p className="text-muted">Pausar e trocar o modo de um projeto vira um pedido: o PC do Alex executa em até 1 minuto.</p>
          )}
        </div>
      )}
      {msg && (
        <p role="status" className="mt-2 text-xs" style={{ color: msg.ok ? 'var(--color-st-active)' : 'var(--parada)' }}>
          {msg.texto}
        </p>
      )}
    </div>
  )
}
