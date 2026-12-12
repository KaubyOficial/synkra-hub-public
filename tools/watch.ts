/**
 * watch.ts — re-sync a cada save de arquivo de memória (chokidar).
 * Editar um projects/*.md ou o MEMORY.md → hub-data.json atualiza em ~1s.
 */
import chokidar from 'chokidar'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { DEFAULT_MEMORY_DIR, sync } from './sync.ts'

const memoryDir = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_MEMORY_DIR
if (!existsSync(memoryDir)) {
  console.error(`✖ memoryDir não encontrado: ${memoryDir}`)
  process.exit(1)
}

function runSync(reason: string) {
  try {
    const { data, errors } = sync(memoryDir)
    const stamp = new Date().toISOString().slice(11, 19)
    if (errors.length) {
      for (const e of errors) console.error(`  ✖ ${e.message}`)
      console.error(`[${stamp}] ${reason} → ${errors.length} erro(s)`)
    } else {
      console.log(`[${stamp}] ${reason} → ${data.projects.length} projetos, ${data.reminders.length} reminders`)
    }
  } catch (err) {
    console.error(`✖ sync falhou: ${(err as Error).message}`)
  }
}

runSync('boot')

const watcher = chokidar.watch(memoryDir, {
  ignoreInitial: true,
  awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 100 },
  depth: 2,
})

let timer: ReturnType<typeof setTimeout> | null = null
const debounced = (reason: string) => {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => runSync(reason), 200)
}

watcher
  .on('change', (p) => debounced(`change ${p.replace(memoryDir, '')}`))
  .on('add', (p) => debounced(`add ${p.replace(memoryDir, '')}`))
  .on('unlink', (p) => debounced(`unlink ${p.replace(memoryDir, '')}`))

console.log(`👀 watching ${memoryDir}\n  (Ctrl-C para parar)`)
