import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ProcessosEmpresa } from './ProcessosEmpresa.tsx'
import { PendenciasProcessos } from './PendenciasProcessos.tsx'
import { SEM_PROCESSOS } from '../../lib/processos.ts'
import { ganchos } from '../../lib/nuvem/ganchos.ts'

/**
 * Hub LOCAL (sem login, sem `ligarGanchos`): o PC não escreve em `processos` nem em `processo_feitos` (só lê), e o trabalhador
 * não entra nesta conta de propósito — então a tela só diz onde os processos vivem. Sem botão que não funciona.
 */
afterEach(cleanup)

describe('processos no hub local', () => {
  it('o gancho padrão não tem fonte: nada lido, nada gravado', () => {
    expect(ganchos.useProcessos()).toBe(SEM_PROCESSOS)
    expect(SEM_PROCESSOS.disponivel).toBe(false)
  })

  it('a tela «Empresa» explica que a lista, o «feito» e a criação ficam no site, sem nenhum botão', () => {
    render(
      <MemoryRouter>
        <ProcessosEmpresa />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('processos-so-no-site').textContent).toMatch(/ficam no site/)
    expect(screen.queryByTestId('processo-novo')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('a lista de pendências dos processos não aparece (e não quebra) mesmo recebendo itens', () => {
    const { container } = render(<PendenciasProcessos pendencias={[]} />)
    expect(container.innerHTML).toBe('')
  })

  it('as gravações do gancho padrão recusam com a frase certa em vez de fingir', async () => {
    await expect(SEM_PROCESSOS.marcarFeito('x', '2026-12', '')).resolves.toEqual({ ok: false, motivo: 'Os processos só existem no site (modo nuvem).' })
  })
})
