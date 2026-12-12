import { useId, useState } from 'react'
import { useNuvemStore } from '../store/useNuvemStore.ts'

/** Moldura das telas sem login (Entrar, conta não liberada, site sem configuração): cartão central, cabe em 375 px. */
export function Moldura({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-bg px-4 py-8">
      <div className="mb-6 flex items-center gap-2 font-semibold">
        <span
          className="grid size-9 place-items-center rounded-lg text-white"
          style={{ background: 'linear-gradient(135deg, var(--color-accent), var(--color-cyan))' }}
          aria-hidden
        >
          S
        </span>
        <span className="text-lg">Synkra Hub</span>
      </div>
      <main className="w-full max-w-sm rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-sm">
        <h1 className="mb-4 text-lg font-bold">{titulo}</h1>
        {children}
      </main>
    </div>
  )
}

const campo =
  'min-h-[44px] w-full rounded-lg border border-border bg-surface-2 px-3 text-base text-text focus:outline-2 focus:outline-offset-1 focus:outline-accent'

/** «Entrar»: e-mail + senha. Não há cadastro: as duas contas são criadas pelo Alex. */
export function EntrarView() {
  const entrar = useNuvemStore((s) => s.entrar)
  const aviso = useNuvemStore((s) => s.aviso)
  const [email, setEmail] = useState('')
  const [senha, setSenha] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [esqueci, setEsqueci] = useState(false)
  const idEmail = useId()
  const idSenha = useId()

  async function enviar(e: React.FormEvent) {
    e.preventDefault()
    if (ocupado) return
    setOcupado(true)
    setErro(null)
    const msg = await entrar(email, senha)
    setOcupado(false)
    if (msg) setErro(msg)
  }

  const mensagem = erro ?? aviso
  return (
    <Moldura titulo="Entrar">
      <form className="flex flex-col gap-4" onSubmit={(e) => void enviar(e)} noValidate={false}>
        <div className="flex flex-col gap-1">
          <label htmlFor={idEmail} className="text-sm text-muted">
            E-mail
          </label>
          <input
            id={idEmail}
            type="email"
            autoComplete="email"
            inputMode="email"
            required
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={campo}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={idSenha} className="text-sm text-muted">
            Senha
          </label>
          <input
            id={idSenha}
            type="password"
            autoComplete="current-password"
            required
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
            className={campo}
          />
        </div>
        <div role="alert" aria-live="assertive" className="min-h-[1.25rem] text-sm" style={{ color: 'var(--parada)' }}>
          {mensagem}
        </div>
        <button
          type="submit"
          disabled={ocupado}
          className="min-h-[44px] rounded-lg bg-accent px-4 text-base font-medium text-white hover:opacity-90 disabled:opacity-60"
        >
          {ocupado ? 'Entrando…' : 'Entrar'}
        </button>
        <button
          type="button"
          onClick={() => setEsqueci((v) => !v)}
          aria-expanded={esqueci}
          className="min-h-[44px] text-sm text-accent hover:underline"
        >
          Esqueci a senha
        </button>
        {esqueci && (
          <p className="rounded-lg bg-surface-2 p-3 text-sm" data-testid="esqueci-senha">
            Fale com o Alex: ele cria uma senha nova para você e te avisa. Não dá para trocar a senha por e-mail aqui.
          </p>
        )}
      </form>
    </Moldura>
  )
}

/** Entrou, mas a conta ainda não está em `pessoas` (a RLS não devolve nada): explica e oferece sair. */
export function NaoLiberadaView() {
  const sair = useNuvemStore((s) => s.sair)
  const email = useNuvemStore((s) => s.email)
  return (
    <Moldura titulo="Sua conta ainda não foi liberada">
      <p className="mb-4 text-sm" role="status">
        Você entrou{email ? ` como ${email}` : ''}, mas o Alex ainda não liberou esta conta para ver o hub. Fale com ele e
        depois entre de novo.
      </p>
      <button
        type="button"
        onClick={() => void sair()}
        className="min-h-[44px] w-full rounded-lg border border-border px-4 text-base hover:bg-surface-2"
      >
        Sair
      </button>
    </Moldura>
  )
}

/** O site foi publicado com a chave errada (ou sem configuração): recusa abrir e diz o porquê. */
export function ConfiguracaoInvalidaView({ motivo }: { motivo: string }) {
  return (
    <Moldura titulo="Este site não pode abrir">
      <p className="text-sm" role="alert" data-testid="config-invalida">
        {motivo}
      </p>
    </Moldura>
  )
}
