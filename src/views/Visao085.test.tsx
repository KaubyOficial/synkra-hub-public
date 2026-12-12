import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { ContagensTabela, InboxBlock } from '../components/autopilot/Inbox.tsx'
import { AGORA_FIXO, ESTADO_LOCAL, INBOX_LOCAL } from '../test/inboxLocalFixture.ts'
import { BOTOES } from '../test/autopilotFixtures.ts'

/**
 * Story 08.5 · regressão: no hub LOCAL (sem login) a tela e os números do Início são EXATAMENTE os de antes da story.
 * `inicio-local.baseline.html` guarda o HTML gravado com o mesmo inbox fixo e o mesmo relógio: o HTML de hoje
 * tem de ser igual, byte a byte, com a lista fechada, com um projeto aberto e com «Ver tudo».
 */
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(AGORA_FIXO))
  useAutopilotStore.setState({ online: true, inbox: INBOX_LOCAL, estado: ESTADO_LOCAL, erro: null, botoes: BOTOES })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('hub local: o Início é o de antes (HTML igual ao baseline)', () => {
  it('lista fechada, projeto aberto e «Ver tudo»', async () => {
    const { container } = render(
      <MemoryRouter>
        <InboxBlock />
        <ContagensTabela semPausados />
      </MemoryRouter>,
    )
    const partes: string[] = []
    partes.push('<!-- FECHADO -->' + container.innerHTML)
    fireEvent.click(screen.getByTestId('bloco-omega'))
    partes.push('<!-- BLOCO OMEGA -->' + container.innerHTML)
    fireEvent.click(screen.getByTestId('ver-tudo'))
    partes.push('<!-- VER TUDO -->' + container.innerHTML)
    await expect(partes.join('\n')).toMatchFileSnapshot('../test/inicio-local.baseline.html')
  })

  it('os números são os do PC: 4 esperam, 3 com outra pessoa, 1 que ninguém roda; sem seletor', () => {
    render(
      <MemoryRouter>
        <InboxBlock />
      </MemoryRouter>,
    )
    const secao = screen.getByRole('region', { name: 'Esperando você' })
    expect(secao.querySelector('h2')?.textContent).toBe('Esperando você 4· 3 com outra pessoa· 1 que ninguém roda')
    expect(screen.queryByTestId('seletor-visao')).toBeNull()
    expect(within(secao).queryByText('Empresa')).toBeNull()
  })
})
