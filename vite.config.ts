/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'node:path'
import { DADOS_VAZIOS } from './src/lib/dadosVazios.ts'

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

/**
 * Épico 03: com SYNKRA_TOKEN no `.env` o hub abre na rede de casa (o notebook). A API do autopilot tem
 * senha; o write-back antigo (Fastify 5274, `/api`) NÃO tem — então `/api` só atende quem está nesta
 * máquina. Middleware do plugin roda antes do proxy do Vite.
 */
function soLocalParaWriteBack(): Plugin {
  return {
    name: 'synkra-write-back-so-local',
    configureServer(server) {
      server.middlewares.use('/api', (req, res, next) => {
        if (LOOPBACK.has(req.socket.remoteAddress ?? '')) return next()
        res.statusCode = 403
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.end(JSON.stringify({ erro: 'o write-back da memória só atende esta máquina' }))
      })
    },
  }
}

/**
 * 🔒 Build do modo nuvem (`VITE_MODO=nuvem`): o `hub-data.json` (a memória do Alex) NÃO entra no pacote.
 * O site é público: qualquer pessoa baixa o JavaScript sem entrar. O import do arquivo é trocado pelo conjunto
 * vazio; os dados reais só chegam depois do login (tabela `snapshot`, RLS). O arquivo em disco nem é lido.
 */
function memoriaForaDaNuvem(): Plugin {
  const VAZIO = '\0synkra-hub-data-vazio'
  return {
    name: 'synkra-memoria-fora-da-nuvem',
    enforce: 'pre',
    resolveId(source) {
      return /(^|\/)data\/hub-data\.json$/.test(source.replace(/\\/g, '/')) ? VAZIO : null
    },
    load(id) {
      return id === VAZIO ? `export default ${JSON.stringify(DADOS_VAZIOS)}` : null
    },
  }
}

/**
 * `vite --mode nuvemdemo` (npm run dev:nuvem): o site em modo nuvem com um Supabase de MENTIRA em memória, com
 * dados de exemplo. Só existe neste modo; o build de produção nunca passa por aqui. Sem proxy para /api nem
 * /autopilot: nada do hub local é tocado (nem preciso dele de pé).
 */
function supabaseDeMentira(): Plugin {
  const REAL = resolve(process.cwd(), 'src/lib/nuvem/clienteSupabase.ts').replace(/\\/g, '/').toLowerCase()
  const DEMO = resolve(process.cwd(), 'src/dev/clienteDemo.ts')
  return {
    name: 'synkra-supabase-de-mentira',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || !/clienteSupabase(\.ts)?$/.test(source)) return null
      const r = await this.resolve(source, importer, { ...options, skipSelf: true })
      return r && r.id.replace(/\\/g, '/').toLowerCase() === REAL ? DEMO : null
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const demoNuvem = mode === 'nuvemdemo'
  const nuvem = demoNuvem || (process.env.VITE_MODO ?? env.VITE_MODO ?? '').trim() === 'nuvem'
  const naRede = !nuvem && Boolean((process.env.SYNKRA_TOKEN ?? env.SYNKRA_TOKEN ?? '').trim())
  return {
    plugins: [
      ...(nuvem ? [memoriaForaDaNuvem()] : []),
      ...(demoNuvem ? [supabaseDeMentira()] : []),
      react(),
      tailwindcss(),
      ...(nuvem ? [] : [soLocalParaWriteBack()]),
    ],
    define: demoNuvem
      ? {
          'import.meta.env.VITE_MODO': JSON.stringify('nuvem'),
          'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://exemplo.supabase.invalid'),
          'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('sb_publishable_exemplo_nao_e_chave_de_verdade'),
        }
      : undefined,
    server: {
      // Reserved slot in the workspace-wide port map (scripts/launchers/projects.json).
      // strictPort so a collision fails loudly instead of sliding to a port the
      // desktop launcher won't open.
      // O modo nuvem de demonstração usa outra porta (5275, fora do mapa de portas) para nunca
      // esbarrar no hub de verdade que pode estar de pé em 5273.
      port: demoNuvem ? 5275 : 5273,
      strictPort: true,
      // Sem senha: só esta máquina. Com SYNKRA_TOKEN: a rede de casa (o notebook), com a senha da API.
      host: naRede ? '0.0.0.0' : 'localhost',
      proxy: nuvem ? undefined : {
        // Write-back API (Epic 7). MVP works read-only without it.
        '/api': 'http://localhost:5274',
        // Autopilot API (FastAPI, plan docs/autopilot). Port 5296 chosen by the owner 2026-10-27.
        // 127.0.0.1, not localhost: uvicorn binds IPv4 and Node may resolve localhost to ::1.
        '/autopilot': 'http://127.0.0.1:5296',
      },
    },
    test: {
      globals: true,
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      // tests/db: banco do Supabase em PGlite (cada arquivo troca para o ambiente node)
      include: ['src/**/*.test.{ts,tsx}', 'tools/**/*.test.ts', 'tests/db/**/*.test.ts'],
      coverage: {
        include: ['tools/parse.ts'],
        thresholds: { statements: 90, branches: 90, functions: 90, lines: 90 },
      },
    },
  }
})
