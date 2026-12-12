import { Suspense, lazy } from 'react'
import { MODO_NUVEM } from '../../lib/modo.ts'

/** O seletor «Alex | Sam | Empresa» só existe no modo nuvem: import dinâmico, o pacote do hub local não o leva. */
const SeletorLazy = MODO_NUVEM ? lazy(() => import('./SeletorVisao.tsx').then((m) => ({ default: m.SeletorVisao }))) : null

export function SeletorVisaoNuvem() {
  if (!SeletorLazy) return null
  return (
    <Suspense fallback={null}>
      <SeletorLazy />
    </Suspense>
  )
}
