/**
 * As 2 regras de entrada do firewall para abrir o hub do notebook (Épico 03, story 03.1) — a mesma
 * receita do painel do painel (proj-ferramenta/ui/scripts/liberar-firewall.mjs).
 *
 * Só faz sentido com SYNKRA_TOKEN no `.env` do hub: sem senha, o Vite e a API escutam só em
 * 127.0.0.1 e a rede de casa não chega neles de qualquer jeito.
 *
 * Precisa de prompt ELEVADO. Sem elevacao, o `netsh` responde "Acesso negado" e este script diz
 * exatamente isso em vez de fingir sucesso.
 */
import { spawnSync } from 'node:child_process'

if (process.platform !== 'win32') {
  console.error('[firewall] este script e do Windows.')
  process.exit(1)
}

const REGRAS = [
  { nome: 'Synkra Hub (tela 5273)', porta: 5273 },
  { nome: 'Synkra Hub (API do autopilot 5296)', porta: 5296 },
]

let falhou = false
for (const r of REGRAS) {
  spawnSync('netsh', ['advfirewall', 'firewall', 'delete', 'rule', `name=${r.nome}`], { stdio: 'ignore' })
  const out = spawnSync(
    'netsh',
    ['advfirewall', 'firewall', 'add', 'rule', `name=${r.nome}`, 'dir=in', 'action=allow', 'protocol=TCP',
      `localport=${r.porta}`, 'profile=private'],
    { encoding: 'utf-8' },
  )
  const texto = `${out.stdout ?? ''}${out.stderr ?? ''}`
  if (out.status === 0) {
    console.log(`[firewall] OK  ${r.nome} (TCP ${r.porta}, perfil privado)`)
  } else {
    falhou = true
    console.error(`[firewall] FALHOU ${r.nome}: ${texto.trim() || 'sem saida'}`)
  }
}

if (falhou) {
  console.error('')
  console.error('[firewall] abra um PowerShell COMO ADMINISTRADOR e rode de novo:')
  console.error('           npm run firewall:liberar')
  process.exit(1)
}
console.log('[firewall] pronto — o hub responde na LAN (perfil de rede privada), com a senha do .env.')
