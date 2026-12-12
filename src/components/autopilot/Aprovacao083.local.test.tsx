import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useAutopilotStore } from '../../store/useAutopilotStore.ts'
import { Botoes } from './Botoes.tsx'
import { BOTOES, fetchFalso, item } from '../../test/autopilotFixtures.ts'

/**
 * 08.3 (decisão de projeto): as aprovações guardadas são só do site. No hub LOCAL (sem `VITE_MODO=nuvem`) os botões de aprovação
 * funcionam como sempre: sem prova, sem espera de texto, e a API local nunca recebe o campo `prova`.
 */

beforeEach(() => {
  useAutopilotStore.setState({ online: true, botoes: BOTOES, estado: null, health: null })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('hub local: aprovar continua como era', () => {
  it('«Aprovar outline» e «Escrita final OK» ligados, sem aviso de prova, e o corpo enviado à API não tem `prova`', async () => {
    const { fn, chamadas } = fetchFalso({ '/autopilot/acoes/aprovar_outline': { ok: true, mensagem: '✅ aprovar_outline' } })
    vi.stubGlobal('fetch', fn)
    const it_ = item({ gate: { instrucao: 'Leia e aprove', botoes: ['aprovar_outline', 'escrita_final_ok'], links: [] } })
    render(
      <MemoryRouter>
        <Botoes item={it_} />
      </MemoryRouter>,
    )
    const aprovar = screen.getByRole('button', { name: 'Aprovar outline' })
    expect(aprovar).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Escrita final OK' })).toBeEnabled()
    expect(screen.queryByTestId(/^sem-prova-/)).toBeNull()
    fireEvent.click(aprovar)
    await waitFor(() => expect(chamadas).toHaveLength(1))
    const corpo = JSON.parse(String(chamadas[0].init?.body))
    expect(corpo).toEqual({ projeto: it_.projeto, item: it_.item })
    expect(JSON.stringify(corpo)).not.toContain('prova')
  })
})
