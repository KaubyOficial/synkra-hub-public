/**
 * sync.ts — memory/*.md → src/data/hub-data.json
 *
 * Lê todos os arquivos projects/*.md, extrai o bloco hub:, valida, normaliza,
 * deriva nome/descrição/progresso, agrega reminders do MEMORY.md e emite o
 * contrato hub-data.json. Blocos inválidos falham alto com arquivo:linha.
 *
 *   npm run sync           # usa o memoryDir padrão
 *   npm run sync -- <dir>  # override do diretório memory/
 */
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, existsSync } from 'node:fs'
import { join, resolve, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'
import { SCHEMA_VERSION, type HubData, type HubProject } from '../src/lib/types.ts'
import { DADOS_VAZIOS } from '../src/lib/dadosVazios.ts'
import {
  HubParseError,
  deriveDescription,
  deriveName,
  extractHubBlock,
  foraDoHub,
  modoWarnings,
  needsHubProject,
  normalizeProject,
  parseHubYaml,
  parseReminders,
  resolveHierarchy,
  slugify,
} from './parse.ts'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')

/** Pasta de notas padrão: `SYNKRA_MEMORY_DIR`, ou `examples/memory` deste repositório. */
export const DEFAULT_MEMORY_DIR = process.env.SYNKRA_MEMORY_DIR ? resolve(process.env.SYNKRA_MEMORY_DIR) : resolve(ROOT, 'examples', 'memory')

export interface SyncResult {
  data: HubData
  outFile: string
  errors: HubParseError[]
  /** ids dos arquivos com `fora_do_hub: true` (pulados; não aparecem em `projects`) */
  foraDoHub: string[]
}

/** Registro do autopilot: `loops/_global.yaml` (modo de cada loop). Ausente = sem checagem de divergência. */
export const GLOBAL_YAML = resolve(ROOT, 'loops', '_global.yaml')

/** `modos` do registro do autopilot ({loop: autonomo|observar|pausado}) ou null se ausente/ilegível. */
export function lerModos(globalYaml = GLOBAL_YAML): Record<string, string> | null {
  if (!existsSync(globalYaml)) return null
  try {
    const g = parseYaml(readFileSync(globalYaml, 'utf8')) as { modos?: Record<string, string> } | null
    return g?.modos && typeof g.modos === 'object' ? g.modos : null
  } catch {
    return null
  }
}

export function buildHubData(
  memoryDir: string,
  opts: { globalYaml?: string } = {},
): { data: HubData; errors: HubParseError[]; semMapa: string[]; foraDoHub: string[] } {
  const projectsDir = join(memoryDir, 'projects')
  const errors: HubParseError[] = []
  const foraDoHubIds: string[] = []
  let projects: HubProject[] = []
  const lines: Record<string, number> = {}
  let sourceMtime = 0

  const memoryIndexPath = join(memoryDir, 'MEMORY.md')
  let reminders: HubData['reminders'] = []
  if (existsSync(memoryIndexPath)) {
    const idx = readFileSync(memoryIndexPath, 'utf8')
    reminders = parseReminders(idx)
    sourceMtime = Math.max(sourceMtime, statSync(memoryIndexPath).mtimeMs)
  }

  const files = existsSync(projectsDir)
    ? readdirSync(projectsDir).filter((f) => f.endsWith('.md'))
    : []

  for (const f of files) {
    const file = join(projectsDir, f)
    const stat = statSync(file)
    sourceMtime = Math.max(sourceMtime, stat.mtimeMs)
    const content = readFileSync(file, 'utf8')
    const id = slugify(basename(f, '.md'))
    const fallbackName = deriveName(content, basename(f, '.md'))
    const description = deriveDescription(content)
    const block = extractHubBlock(content)

    if (!block) {
      projects.push(needsHubProject({ id, file, fallbackName, description, mtime: stat.mtimeMs }))
      continue
    }
    try {
      const raw = parseHubYaml(block.yaml, file, block.startLine)
      if (foraDoHub(raw, file, block.startLine)) {
        foraDoHubIds.push(id) // opt-out: fora do hub, sem warning e sem needs-hub
        continue
      }
      const { project } = normalizeProject(raw, {
        id,
        file,
        startLine: block.startLine,
        fallbackName,
        description,
        mtime: stat.mtimeMs,
      })
      projects.push(project)
      lines[id] = block.startLine
    } catch (err) {
      if (err instanceof HubParseError) errors.push(err)
      else throw err
    }
  }

  // EPIC 07 · 07.1: pai/filhos/usada_por (erro = falha alto, como os outros blocos inválidos)
  const hier = resolveHierarchy(projects, lines)
  projects = hier.projects
  errors.push(...hier.errors)

  // EPIC 07 · 07.2: o registro do autopilot diz pausado e o bloco diz outra coisa (ou o contrário)
  let semMapa: string[] = []
  const modos = lerModos(opts.globalYaml)
  if (modos) {
    const mw = modoWarnings(projects, modos)
    semMapa = mw.semMapa
    projects = projects.map((p) => {
      const extra = mw.avisos.get(p.id)
      return extra ? { ...p, warnings: [...p.warnings, ...extra] } : p
    })
  }

  projects.sort((a, b) => b.lastTouched - a.lastTouched)

  const data: HubData = {
    generatedAt: new Date().toISOString(),
    memoryDir,
    sourceMtime,
    schemaVersion: SCHEMA_VERSION,
    projects,
    reminders,
  }
  return { data, errors, semMapa, foraDoHub: foraDoHubIds }
}

export function sync(memoryDir = DEFAULT_MEMORY_DIR): SyncResult & { semMapa: string[] } {
  const { data, errors, semMapa, foraDoHub: fora } = buildHubData(memoryDir)
  const outFile = resolve(ROOT, 'src', 'data', 'hub-data.json')
  mkdirSync(dirname(outFile), { recursive: true })
  writeFileSync(outFile, JSON.stringify(data, null, 2) + '\n', 'utf8')
  return { data, outFile, errors, semMapa, foraDoHub: fora }
}

/**
 * Build do modo nuvem (`VITE_MODO=nuvem`, a máquina do Cloudflare): lá NÃO existe a pasta de memória, e o
 * pacote do site não leva memória nenhuma (vite.config.ts troca o import do arquivo pelo conjunto vazio).
 * O `tsc` só precisa que o arquivo exista: se faltar, cria-se o conjunto vazio; se já existir (esta máquina,
 * com o arquivo real) ele fica EXATAMENTE como está. Nunca lê a memória.
 */
export function garantirArquivoParaNuvem(outFile = resolve(ROOT, 'src', 'data', 'hub-data.json')): 'criado' | 'mantido' {
  if (existsSync(outFile)) return 'mantido'
  mkdirSync(dirname(outFile), { recursive: true })
  writeFileSync(outFile, JSON.stringify(DADOS_VAZIOS, null, 2) + '\n', 'utf8')
  return 'criado'
}

// Executado diretamente?
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain && (process.env.VITE_MODO ?? '').trim() === 'nuvem' && !process.argv[2]) {
  const r = garantirArquivoParaNuvem()
  console.log(`✓ modo nuvem: memória não lida (hub-data.json ${r === 'criado' ? 'criado vazio' : 'já existia, mantido como está'})`)
} else if (isMain) {
  const memoryDir = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_MEMORY_DIR
  if (!existsSync(memoryDir)) {
    console.error(`✖ memoryDir não encontrado: ${memoryDir}`)
    process.exit(1)
  }
  const { data, outFile, errors, semMapa, foraDoHub: fora } = sync(memoryDir)
  for (const e of errors) console.error(`✖ ${e.message}`)
  const withBlock = data.projects.filter((p) => p.hasHubBlock).length
  const needsHub = data.projects.length - withBlock
  const filhos = data.projects.filter((p) => p.pai).length
  const pausados = data.projects.filter((p) => p.status === 'paused').length
  const avisos = data.projects.reduce((n, p) => n + p.warnings.length, 0)
  console.log(
    `✓ ${outFile}\n  ${data.projects.length} projetos (${withBlock} com bloco hub:, ${needsHub} needs-hub, ${fora.length} fora do hub) · ${data.reminders.length} reminders\n  grade: ${data.projects.length - filhos} raízes + ${filhos} subprojetos · ${pausados} pausados · ${avisos} warning(s) nos cards`,
  )
  for (const l of semMapa) {
    console.warn(`⚠ loop "${l}" de loops/_global.yaml sem projeto em LOOP_PARA_PROJETO (tools/parse.ts) — divergência de pausa não checada`)
  }
  if (errors.length) {
    console.error(`\n${errors.length} bloco(s) inválido(s) — corrija e rode sync de novo.`)
    process.exit(1)
  }
}
