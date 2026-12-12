/**
 * 🔒 O navegador só pode receber a chave PÚBLICA (publicável/anon). Quem tiver a chave secreta (ou o JWT
 * `service_role`) ignora a RLS e lê/escreve tudo: se ela aparecer aqui, o site se recusa a abrir.
 */

export type ResultadoChave = { ok: true } | { ok: false; motivo: string }

function papelDoJwt(chave: string): string | null {
  const partes = chave.split('.')
  if (partes.length !== 3) return null
  try {
    const base64 = partes[1].replace(/-/g, '+').replace(/_/g, '/')
    const json = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))
    const corpo = JSON.parse(json) as { role?: unknown }
    return typeof corpo.role === 'string' ? corpo.role : null
  } catch {
    return null
  }
}

export function validarChavePublica(chave: string | undefined): ResultadoChave {
  const c = (chave ?? '').trim()
  if (!c) return { ok: false, motivo: 'A chave pública do Supabase não foi configurada neste site (VITE_SUPABASE_ANON_KEY).' }
  if (c.startsWith('sb_secret_'))
    return {
      ok: false,
      motivo:
        'Este site recebeu a chave SECRETA do Supabase no lugar da pública. Por segurança ele não abre. Troque por a chave «publishable»/«anon» e gere uma nova chave secreta no Supabase.',
    }
  if (papelDoJwt(c) === 'service_role')
    return {
      ok: false,
      motivo:
        'Este site recebeu a chave «service_role» do Supabase no lugar da pública. Por segurança ele não abre. Troque pela chave «anon» e gere uma nova chave service_role no Supabase.',
    }
  return { ok: true }
}

export function validarEndereco(url: string | undefined): ResultadoChave {
  const u = (url ?? '').trim()
  if (!u) return { ok: false, motivo: 'O endereço do Supabase não foi configurado neste site (VITE_SUPABASE_URL).' }
  try {
    const p = new URL(u)
    if (p.protocol !== 'https:' && !(p.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(p.hostname)))
      return { ok: false, motivo: 'O endereço do Supabase configurado neste site precisa começar com https://.' }
  } catch {
    return { ok: false, motivo: 'O endereço do Supabase configurado neste site não é um endereço válido.' }
  }
  return { ok: true }
}
