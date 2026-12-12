import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAutopilotStore } from './useAutopilotStore.ts'

/** O hub local escuta o SSE do PC: um clique feito ONLINE e executado pelo trabalhador (`comando_online`) recarrega a tela. */
class FakeEventSource {
  static ultimo: FakeEventSource
  oyentes: Record<string, ((e: MessageEvent) => void)[]> = {}
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor() {
    FakeEventSource.ultimo = this
  }
  addEventListener(t: string, f: (e: MessageEvent) => void) {
    ;(this.oyentes[t] ??= []).push(f)
  }
  close() {}
  emitir(t: string, dado: unknown) {
    for (const f of this.oyentes[t] ?? []) f({ data: JSON.stringify(dado) } as MessageEvent)
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('SSE do hub local', () => {
  it('escuta `comando_online` e guarda o evento (as telas de item e de projeto releem por ele)', () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    const desligar = useAutopilotStore.getState().ligarSSE()
    expect(Object.keys(FakeEventSource.ultimo.oyentes)).toContain('comando_online')
    const ev = { tipo: 'comando_online', quando: '2026-11-30T20:00:00-03:00', projeto: 'beta', item: 'J.011', por: 'Sam', resultado: 'feito' }
    FakeEventSource.ultimo.emitir('comando_online', ev)
    expect(useAutopilotStore.getState().ultimoEvento).toEqual(ev)
    desligar()
  })
})
