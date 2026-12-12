/**
 * Dois modos, um app (EPIC 08 · 08.4).
 *
 *  · local  — o hub de sempre: API do write-back (/api) e do autopilot (/autopilot), sem login.
 *  · nuvem  — o site no Cloudflare: lê a tabela `snapshot` do Supabase e escreve em `comandos`; pede login.
 *
 * `VITE_MODO` é trocado por texto fixo na hora do build, então no build local todo o ramo «nuvem» (e o
 * Supabase) sai do pacote: ver `src/lib/nuvem/bundle.test.ts`. Ausente ou diferente de «nuvem» = local.
 */
export const MODO_NUVEM: boolean = import.meta.env.VITE_MODO === 'nuvem'
