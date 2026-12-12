import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { LinkRow } from '../../components/LinkRow.tsx'
import { AbrirLinkNuvem } from '../../components/nuvem/AbrirLinkNuvem.tsx'
import { ganchos } from './ganchos.ts'
import { useLinksStore } from './links.ts'
import type { HubLink } from '../types.ts'

// SEM mock de `modo.ts`: este arquivo prova que o hub LOCAL segue como sempre (o endereço vem do próprio dado).
const link = (over: Partial<HubLink> = {}): HubLink => ({
  id: 'x:link:0',
  label: 'Repo X',
  url: 'https://github.com/exemplo/projeto-x',
  type: 'repo',
  projectId: 'x',
  projectName: 'Projeto X',
  ...over,
})

afterEach(cleanup)

describe('modo local: links como sempre', () => {
  it('o gancho do endereço devolve o `url` do dado, sem tabela e sem cliente', () => {
    const resolver = ganchos.useEnderecoDeLink()
    expect(resolver(link())).toBe('https://github.com/exemplo/projeto-x')
    expect(resolver(link({ url: '' }))).toBe('')
  })

  it('LinkRow abre o endereço do dado (nova aba) e oferece «copiar»', () => {
    render(<LinkRow link={link()} />)
    const a = screen.getByRole('link', { name: /Repo X/ })
    expect(a).toHaveAttribute('href', 'https://github.com/exemplo/projeto-x')
    expect(a).toHaveAttribute('target', '_blank')
    expect(screen.getByText('copiar')).toBeInTheDocument()
  })

  it('LinkRow com url vazia segue «indisponível» (nunca um href em branco)', () => {
    render(<LinkRow link={link({ url: '' })} />)
    expect(screen.getByTestId('link-indisponivel')).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('o botão de link online não existe no hub local e a tabela de links nunca é lida', () => {
    const { container } = render(<AbrirLinkNuvem projeto="beta" item="J.011" nome="doc_roteiro" rotulo="Doc" />)
    expect(container).toBeEmptyDOMElement()
    expect(useLinksStore.getState().escopos).toEqual({})
  })
})
