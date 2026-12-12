import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { criarClienteSupabase, MAX_PAGINAS_LINKS, PAGINA_LINKS } from './clienteSupabase.ts'
import { ErroNuvem, type LinhaLink } from './tipos.ts'

/** Um Supabase falso que corta cada resposta em 1000 linhas (como o de verdade) e obedece `range`. Nada de rede. */
function falso(linhas: LinhaLink[], opts: { falharNaPagina?: number; corte?: number } = {}) {
  const pedidos: { de: number; ate: number; ordem: string[]; filtros: string[] }[] = []
  const sb = {
    from(tabela: string) {
      expect(tabela).toBe('links')
      const estado = { filtros: [] as string[], ordem: [] as string[], de: 0, ate: 0 }
      const cadeia: Record<string, unknown> = {}
      cadeia.select = () => cadeia
      cadeia.eq = (c: string, v: string) => (estado.filtros.push(`${c}=${v}`), cadeia)
      cadeia.neq = (c: string, v: string) => (estado.filtros.push(`${c}!=${v}`), cadeia)
      cadeia.order = (c: string) => (estado.ordem.push(c), cadeia)
      cadeia.range = (de: number, ate: number) => ((estado.de = de), (estado.ate = ate), cadeia)
      cadeia.then = (ok: (r: unknown) => unknown) => {
        pedidos.push({ de: estado.de, ate: estado.ate, ordem: estado.ordem, filtros: estado.filtros })
        if (opts.falharNaPagina !== undefined && pedidos.length - 1 === opts.falharNaPagina)
          return Promise.resolve(ok({ data: null, error: { message: 'boom', status: 500 }, status: 500 }))
        const teto = Math.min(estado.ate - estado.de + 1, opts.corte ?? PAGINA_LINKS) // o servidor corta em 1000 (ou no `corte`)
        return Promise.resolve(ok({ data: linhas.slice(estado.de, estado.de + teto), error: null, status: 200 }))
      }
      return cadeia
    },
  } as unknown as SupabaseClient
  return { cliente: criarClienteSupabase(sb), pedidos }
}

const muitas = (n: number): LinhaLink[] =>
  Array.from({ length: n }, (_, i) => ({ projeto: 'x', item: 'I', nome: `n${String(i).padStart(5, '0')}`, url: 'https://exemplo.com/a', rotulo: null }))

describe('lerLinks lê página a página (o servidor corta em 1000)', () => {
  it('2500 linhas chegam inteiras, em ordem estável, parando só na página vazia', async () => {
    const { cliente, pedidos } = falso(muitas(2500))
    const r = await cliente.lerLinks({ projeto: 'x' })
    expect(r).toHaveLength(2500)
    expect(new Set(r.map((l) => l.nome)).size).toBe(2500)
    expect(pedidos.map((p) => p.de)).toEqual([0, 1000, 2000, 2500]) // avança pelo que recebeu
    for (const p of pedidos) {
      expect(p.ordem).toEqual(['projeto', 'item', 'nome'])
      expect(p.filtros).toEqual(['projeto=x', 'item!='])
    }
  })

  it('servidor que corta em 500: a página seguinte começa onde a anterior terminou, nenhuma linha é pulada', async () => {
    const { cliente, pedidos } = falso(muitas(1700), { corte: 500 })
    const r = await cliente.lerLinks({ projeto: 'x' })
    expect(r).toHaveLength(1700)
    expect(new Set(r.map((l) => l.nome)).size).toBe(1700)
    expect(r.map((l) => l.nome)).toEqual([...r.map((l) => l.nome)].sort())
    expect(pedidos.map((p) => p.de)).toEqual([0, 500, 1000, 1500, 1700])
  })

  it('exatamente 1000 linhas (múltiplo da página) também termina, com uma página vazia a mais', async () => {
    const { cliente, pedidos } = falso(muitas(1000))
    expect(await cliente.lerLinks({ hub: true })).toHaveLength(1000)
    expect(pedidos).toHaveLength(2)
    expect(pedidos[0].filtros).toEqual(['item='])
  })

  it('uma falha no meio levanta (nunca devolve meia lista que pareça inteira)', async () => {
    const { cliente } = falso(muitas(2500), { falharNaPagina: 1 })
    await expect(cliente.lerLinks({ projeto: 'x' })).rejects.toBeInstanceOf(ErroNuvem)
  })

  it('tabela sem fim não pede para sempre: passa do teto de páginas e levanta', async () => {
    const { cliente, pedidos } = falso(muitas(MAX_PAGINAS_LINKS * PAGINA_LINKS + 5))
    await expect(cliente.lerLinks({ projeto: 'x' })).rejects.toBeInstanceOf(ErroNuvem)
    expect(pedidos).toHaveLength(MAX_PAGINAS_LINKS)
  })
})
