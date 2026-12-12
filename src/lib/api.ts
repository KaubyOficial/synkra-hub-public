/**
 * Cliente da API de write-back (Epic 7). O MVP funciona read-only sem ela;
 * `isApiAvailable()` permite a UI degradar graciosamente quando o server.ts
 * não está rodando.
 */
import type { HubData, TaskStatus } from './types.ts'
import { MODO_NUVEM } from './modo.ts'

export interface PatchTaskBody {
  projectId: string
  taskId: string
  /** O título que quem clicou estava vendo. Só o modo nuvem usa: o PC recusa o pedido se a tarefa dessa posição já mudou. */
  tituloEsperado?: string
  status?: TaskStatus
  due?: string | null
}

export interface AddTaskBody {
  projectId: string
  title: string
  status?: TaskStatus
  due?: string
}

export interface AddLinkBody {
  projectId: string
  label: string
  url: string
  type?: string
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  if (!res.ok) {
    const msg = await res.text().catch(() => res.statusText)
    throw new Error(`API ${res.status}: ${msg}`)
  }
  return res.json() as Promise<T>
}

export async function ping(): Promise<boolean> {
  if (MODO_NUVEM) return true // as escritas viram pedidos na fila; ninguém fala com o write-back daqui
  try {
    const res = await fetch('/api/health', { signal: AbortSignal.timeout(800) })
    return res.ok
  } catch {
    return false
  }
}

/** O que vai no corpo do write-back local (o título esperado só existe para o modo nuvem). */
function semTitulo<T extends { tituloEsperado?: string }>(b: T): Omit<T, 'tituloEsperado'> {
  const { tituloEsperado, ...resto } = b
  void tituloEsperado
  return resto
}

const apiLocal = {
  getData: () => req<HubData>('/data'),
  patchTask: (b: PatchTaskBody) =>
    req<{ ok: true; mtime: number }>('/task', { method: 'PATCH', body: JSON.stringify(semTitulo(b)) }),
  /** «Não precisa mais»: a linha da task SAI do bloco `hub:` (sem ✅, sem riscado). */
  removeTask: (b: { projectId: string; taskId: string; tituloEsperado?: string }) =>
    req<{ ok: true; mtime: number }>('/task/remove', { method: 'POST', body: JSON.stringify(semTitulo(b)) }),
  addTask: (b: AddTaskBody) =>
    req<{ ok: true }>('/task', { method: 'POST', body: JSON.stringify(b) }),
  addLink: (b: AddLinkBody) =>
    req<{ ok: true }>('/link', { method: 'POST', body: JSON.stringify(b) }),
  setProgress: (projectId: string, progress: number | 'auto') =>
    req<{ ok: true }>('/progress', {
      method: 'PATCH',
      body: JSON.stringify({ projectId, progress }),
    }),
}

/** Modo nuvem: as mesmas funções, mas cada escrita vira um pedido na fila (src/lib/nuvem/fonte.ts). */
function viaNuvem(): typeof apiLocal {
  const chamar = (nome: string) => (...args: unknown[]) =>
    import('./nuvem/fonte.ts').then((m) => (m.apiNuvem as unknown as Record<string, (...a: unknown[]) => unknown>)[nome](...args))
  return Object.fromEntries(Object.keys(apiLocal).map((k) => [k, chamar(k)])) as unknown as typeof apiLocal
}

export const api: typeof apiLocal = MODO_NUVEM ? viaNuvem() : apiLocal
