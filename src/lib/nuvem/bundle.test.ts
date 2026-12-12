// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { build } from 'vite'

/**
 * 🔒 O que vai no PACOTE (o JavaScript que qualquer um baixa sem entrar):
 *
 *  · build do modo nuvem: NADA da memória do Alex (os projetos, tarefas, caminhos do `hub-data.json` real),
 *    nada do modo demonstração, nenhuma chave secreta — e o Supabase presente;
 *  · build do hub local: nem uma linha do Supabase nem do login.
 *
 * Só imprime CONTAGENS, nunca o conteúdo dos marcadores.
 */

const RAIZ = process.cwd()
const ARQ_HUB = resolve(RAIZ, 'src/data/hub-data.json')
const temArquivoReal = existsSync(ARQ_HUB)

function listar(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? listar(p) : [p]
  })
}
const textoDe = (dir: string) => listar(dir).map((f) => readFileSync(f, 'utf8'))

/** Os fonte do app (sem testes): o que está AQUI pode estar no pacote sem ser vazamento. */
function fontes(): string {
  return listar(resolve(RAIZ, 'src'))
    .filter((f) => /\.(ts|tsx|css)$/.test(f) && !/\.test\./.test(f) && !/[\\/]data[\\/]/.test(f))
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n')
}

/** Frases que só existem nos DADOS reais: nomes, ids, tarefas, rótulos de link, caminhos. */
function marcadores(): string[] {
  const real = JSON.parse(readFileSync(ARQ_HUB, 'utf8')) as {
    memoryDir: string
    projects: { id: string; name: string; file: string; tasks: { title: string }[]; links: { label: string }[] }[]
  }
  const todos = new Set<string>([real.memoryDir])
  for (const p of real.projects) {
    for (const v of [p.id, p.name, p.file]) if (v.length >= 8) todos.add(v)
    for (const t of p.tasks) if (t.title.length >= 12) todos.add(t.title)
    for (const l of p.links) if (l.label.length >= 8) todos.add(l.label)
  }
  const codigo = fontes()
  return [...todos].filter((m) => m && !codigo.includes(m)) // o que o próprio app já escreve não conta
}

let pastaLocal = ''
let pastaNuvem = ''
let vazia = ''
let textoLocal: string[] = []
let textoNuvem: string[] = []

async function construir(modo: '' | 'nuvem', saida: string) {
  const antes = { ...process.env }
  process.env.VITE_MODO = modo
  process.env.VITE_SUPABASE_URL = modo ? 'https://exemplo.supabase.co' : ''
  process.env.VITE_SUPABASE_ANON_KEY = modo ? 'sb_publishable_exemplo_nao_e_chave' : ''
  try {
    await build({
      root: RAIZ,
      configFile: resolve(RAIZ, 'vite.config.ts'),
      logLevel: 'silent',
      envDir: vazia, // nenhum .env desta máquina entra na conta
      build: { outDir: saida, emptyOutDir: true, reportCompressedSize: false },
    })
  } finally {
    for (const k of ['VITE_MODO', 'VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY']) {
      if (antes[k] === undefined) delete process.env[k]
      else process.env[k] = antes[k]
    }
  }
}

beforeAll(async () => {
  const base = mkdtempSync(join(tmpdir(), 'synkra-bundle-'))
  vazia = join(base, 'env-vazio')
  pastaLocal = join(base, 'dist-local')
  pastaNuvem = join(base, 'dist-nuvem')
  await construir('', pastaLocal)
  await construir('nuvem', pastaNuvem)
  textoLocal = textoDe(pastaLocal)
  textoNuvem = textoDe(pastaNuvem)
}, 180_000)

afterAll(() => {
  for (const p of [pastaLocal, pastaNuvem]) if (p) rmSync(resolve(p, '..'), { recursive: true, force: true })
})

describe('build do modo NUVEM', () => {
  it('não leva memória nenhuma: zero marcadores do hub-data real (só contagem)', () => {
    if (!temArquivoReal) return // máquina sem o arquivo real (ex.: uma máquina de build): nada a comparar
    const ms = marcadores()
    const achados = ms.filter((m) => textoNuvem.some((t) => t.includes(m)))
    console.log(`bundle nuvem: ${ms.length} marcadores do hub-data real, ${achados.length} encontrados`)
    expect(ms.length).toBeGreaterThan(5)
    expect(achados.length).toBe(0)
  })

  it('o scanner funciona: o build LOCAL (que leva o hub-data) tem os marcadores', () => {
    if (!temArquivoReal) return
    const ms = marcadores()
    const achados = ms.filter((m) => textoLocal.some((t) => t.includes(m)))
    console.log(`bundle local: ${ms.length} marcadores, ${achados.length} encontrados (controle positivo)`)
    expect(achados.length).toBeGreaterThan(ms.length / 2)
  })

  it('leva o Supabase (controle) e nenhuma chave secreta nem JWT', () => {
    const tudo = textoNuvem.join('\n')
    expect(tudo).toMatch(/GoTrue|signInWithPassword/)
    expect(tudo.match(/sb_secret_[A-Za-z0-9]{8,}/g) ?? []).toHaveLength(0)
    expect(tudo.match(/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}/g) ?? []).toHaveLength(0)
  })

  it('não leva o modo demonstração (cliente de mentira, contas e dados de exemplo)', () => {
    const tudo = textoNuvem.join('\n')
    for (const m of ['person_b@exemplo.com', 'exemplo.supabase.invalid', 'Os 10 rios mais longos', 'senha-certa-123']) {
      expect(tudo.includes(m), m).toBe(false)
    }
  })
})

describe('build do hub LOCAL', () => {
  it('não leva o Supabase, o login nem o modo nuvem', () => {
    const tudo = textoLocal.join('\n')
    // (a palavra «Supabase» pode aparecer nos DADOS da memória; o que não pode é o código da biblioteca)
    expect(tudo.match(/GoTrue|PostgrestClient|supabase-js|@supabase|signInWithPassword/g) ?? []).toHaveLength(0)
    for (const m of ['abrir_link', 'ErroNuvem', 'sb_secret_', 'Esqueci a senha', 'task_patch']) {
      expect(tudo.includes(m), m).toBe(false)
    }
  })
})
