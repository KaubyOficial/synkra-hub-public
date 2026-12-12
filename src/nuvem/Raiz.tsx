import { useEffect } from 'react'
import App from '../App.tsx'
import { FaixaNuvem } from '../components/nuvem/FaixaNuvem.tsx'
import { FilaDePedidos } from '../components/nuvem/FilaDePedidos.tsx'
import { iniciarCiclo } from '../lib/nuvem/ciclo.ts'
import { validarChavePublica, validarEndereco } from '../lib/nuvem/chaveAnon.ts'
import type { ClienteNuvem } from '../lib/nuvem/tipos.ts'
import { useLocalStore } from '../store/useLocalStore.ts'
import { useNuvemStore } from '../store/useNuvemStore.ts'
import { BotaoSair } from './Conta.tsx'
import { ConfiguracaoInvalidaView, EntrarView, NaoLiberadaView } from './EntrarView.tsx'
import { ligarGanchos } from './ligarGanchos.ts'

ligarGanchos()

/**
 * Abre o Supabase. 🔒 Recusa chave secreta ou `service_role` (quem as tiver ignora a RLS): o site NÃO abre.
 * O `supabase-js` só é baixado aqui, por import dinâmico.
 */
export async function abrirClienteDoSite(): Promise<ClienteNuvem> {
  const url = import.meta.env.VITE_SUPABASE_URL
  const chave = import.meta.env.VITE_SUPABASE_ANON_KEY
  const u = validarEndereco(url)
  if (!u.ok) throw new Error(u.motivo)
  const k = validarChavePublica(chave)
  if (!k.ok) throw new Error(k.motivo)
  const { abrirCliente } = await import('../lib/nuvem/clienteSupabase.ts')
  return abrirCliente((url ?? '').trim(), (chave ?? '').trim())
}

/** Logado e liberado: o hub de sempre, lendo da nuvem, com a faixa do PC e a fila de pedidos. */
function Autenticado() {
  useEffect(() => iniciarCiclo(), [])
  return (
    <>
      <App faixa={<FaixaNuvem />} barra={<BotaoSair />} />
      <FilaDePedidos />
    </>
  )
}

/** A raiz do modo `VITE_MODO=nuvem`: configuração → entrar → (liberada?) → hub. */
export default function Raiz() {
  const status = useNuvemStore((s) => s.status)
  const erroConfig = useNuvemStore((s) => s.erroConfig)
  const theme = useLocalStore((s) => s.theme)

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
  }, [theme])

  useEffect(() => {
    void useNuvemStore.getState().iniciar(abrirClienteDoSite)
  }, [])

  if (status === 'configuracao-invalida') return <ConfiguracaoInvalidaView motivo={erroConfig ?? 'Configuração inválida.'} />
  if (status === 'sem-sessao') return <EntrarView />
  if (status === 'nao-liberada') return <NaoLiberadaView />
  if (status === 'ok') return <Autenticado />
  return (
    <div className="grid min-h-full place-items-center p-10 text-sm text-muted" role="status">
      carregando…
    </div>
  )
}
