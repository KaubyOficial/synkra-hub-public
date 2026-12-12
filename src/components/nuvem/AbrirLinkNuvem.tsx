import { Suspense, lazy } from 'react'
import { MODO_NUVEM } from '../../lib/modo.ts'

/** `AbrirLink` só existe no modo nuvem: import dinâmico para o pacote do hub local não levar a fila de pedidos. */
const AbrirLinkLazy = MODO_NUVEM ? lazy(() => import('./AbrirLink.tsx').then((m) => ({ default: m.AbrirLink }))) : null

export function AbrirLinkNuvem(props: { projeto: string; item: string; nome: string; rotulo: string; planilha?: boolean }) {
  if (!AbrirLinkLazy) return null
  return (
    <Suspense fallback={null}>
      <AbrirLinkLazy {...props} />
    </Suspense>
  )
}
