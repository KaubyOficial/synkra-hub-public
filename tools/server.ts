/**
 * server.ts — sobe a API local de write-back (Epic 7) em localhost:5274. SÓ localhost.
 * As rotas vivem em `tools/app.ts` (`buildApp`), para os testes subirem a mesma API sem porta.
 *
 *   npm run server            # porta 5274, memoryDir padrão
 *   npm run server -- <dir>
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DEFAULT_MEMORY_DIR } from './sync.ts'
import { buildApp } from './app.ts'

const PORT = 5274
const memoryDir = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_MEMORY_DIR

if (!existsSync(join(memoryDir, 'projects'))) {
  console.error(`✖ projects/ não encontrado em ${memoryDir}`)
  process.exit(1)
}

buildApp(memoryDir)
  .listen({ port: PORT, host: '127.0.0.1' })
  .then(() => console.log(`🔌 write-back API em http://localhost:${PORT}  (memory: ${memoryDir})`))
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
