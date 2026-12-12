import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App.tsx'
import { MODO_NUVEM } from './lib/modo.ts'

/** `VITE_MODO=nuvem`: a raiz com login. Import dinâmico: o pacote do hub local não leva o modo nuvem. */
const Raiz = MODO_NUVEM ? lazy(() => import('./nuvem/Raiz.tsx')) : null

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      {Raiz ? (
        <Suspense fallback={null}>
          <Raiz />
        </Suspense>
      ) : (
        <App />
      )}
    </BrowserRouter>
  </StrictMode>,
)
