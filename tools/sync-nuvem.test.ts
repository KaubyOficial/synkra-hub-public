import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { garantirArquivoParaNuvem } from './sync.ts'
import { DADOS_VAZIOS } from '../src/lib/dadosVazios.ts'

/** Build do Cloudflare (VITE_MODO=nuvem): sem pasta de memória o `prebuild` não pode falhar nem inventar dados. */
const pastas: string[] = []
const nova = () => {
  const d = mkdtempSync(join(tmpdir(), 'sync-nuvem-'))
  pastas.push(d)
  return d
}
afterEach(() => {
  for (const d of pastas.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('garantirArquivoParaNuvem', () => {
  it('sem o arquivo: cria o conjunto VAZIO (sem projetos), sem ler memória nenhuma', () => {
    const f = join(nova(), 'data', 'hub-data.json')
    expect(garantirArquivoParaNuvem(f)).toBe('criado')
    expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual(DADOS_VAZIOS)
    expect(DADOS_VAZIOS.projects).toHaveLength(0)
  })

  it('com o arquivo real (esta máquina): não toca nele, byte a byte', () => {
    const f = join(nova(), 'hub-data.json')
    writeFileSync(f, '{"projects":[{"id":"x"}],"real":true}\n')
    const antes = readFileSync(f)
    expect(garantirArquivoParaNuvem(f)).toBe('mantido')
    expect(readFileSync(f).equals(antes)).toBe(true)
  })
})
