/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** «nuvem» = o site com login (Supabase); ausente ou outro valor = o hub local de sempre. */
  readonly VITE_MODO?: string
  /** Endereço do projeto Supabase do hub (público). */
  readonly VITE_SUPABASE_URL?: string
  /** Chave publicável/anon do Supabase (pública por desenho; quem protege é a RLS). */
  readonly VITE_SUPABASE_ANON_KEY?: string
}
