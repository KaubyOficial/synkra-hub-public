import { describe, expect, it } from 'vitest'
import { corrigir, lerLeitura } from './corrigir.ts'
import { ChaveAusente, Leitor } from './leitor.ts'
import { criarClienteFalso } from '../../dev/clienteFalso.ts'
import { PESSOA_B } from '../../dev/dadosExemplo.ts'
import { lotes, traduzirErro } from './clienteSupabase.ts'
import { validarChavePublica, validarEndereco } from './chaveAnon.ts'

const SESSAO = { userId: PESSOA_B.id, email: 'person_b@exemplo.com' }
const T0 = '2026-11-30T21:00:00-03:00'

function banco() {
  return criarClienteFalso({ pessoas: [PESSOA_B], sessao: SESSAO })
}

describe('corrigir — as horas certas (08-respostas.md §3)', () => {
  const leitura = lerLeitura({
    ultimo_tick: '2026-11-30T20:58:00-03:00',
    dados_de: { beta: '2026-11-30T20:57:00-03:00', alpha: null },
  })

  it('gerado_em e daemon.ultimo_tick vêm de _leitura.ultimo_tick', () => {
    const r = corrigir('/autopilot/estado', { gerado_em: 'velho', daemon: { vivo: true, ultimo_tick: 'velho' }, projetos: [] }, leitura) as {
      gerado_em: string
      daemon: { ultimo_tick: string; vivo: boolean }
    }
    expect(r.gerado_em).toBe('2026-11-30T20:58:00-03:00')
    expect(r.daemon.ultimo_tick).toBe('2026-11-30T20:58:00-03:00')
    expect(r.daemon.vivo).toBe(true)
  })

  it('dados_de de grupos e de projetos vem de _leitura.dados_de[projeto]; sem hora lá, fica vazio (nunca uma hora nova)', () => {
    const r = corrigir(
      '/autopilot/inbox',
      { grupos: [{ projeto: 'beta', dados_de: 'x' }, { projeto: 'alpha', dados_de: 'y' }, { projeto: 'gamma', dados_de: 'z' }] },
      leitura,
    ) as { grupos: { dados_de: string | null }[] }
    expect(r.grupos.map((g) => g.dados_de)).toEqual(['2026-11-30T20:57:00-03:00', null, null])
    const e = corrigir('/autopilot/estado', { projetos: [{ id: 'beta', dados_de: 'x' }] }, leitura) as { projetos: { dados_de: string }[] }
    expect(e.projetos[0].dados_de).toBe('2026-11-30T20:57:00-03:00')
  })

  it('o mapa corrige o gerado_em de cada projeto também', () => {
    const r = corrigir('/autopilot/mapa', { gerado_em: 'a', projetos: [{ projeto: 'beta', gerado_em: 'b' }] }, leitura) as {
      projetos: { gerado_em: string }[]
    }
    expect(r.projetos[0].gerado_em).toBe('2026-11-30T20:58:00-03:00')
  })

  it('sem _leitura nenhuma hora aparece (vazio), não a hora do envio', () => {
    const r = corrigir('/autopilot/inbox', { gerado_em: '2026-11-30T21:59:00-03:00', grupos: [] }, null) as { gerado_em: string }
    expect(r.gerado_em).toBe('')
  })

  it('não mexe no que não é objeto, nem na própria _leitura, nem muda o original', () => {
    expect(corrigir('/x', 'texto', leitura)).toBe('texto')
    const original = { gerado_em: 'a' }
    corrigir('/y', original, leitura)
    expect(original.gerado_em).toBe('a')
  })
})

describe('Leitor — lê pouco (plano Free: 5 GB/mês de saída)', () => {
  it('só baixa a chave pedida; o resto do snapshot nunca sai', async () => {
    const c = banco()
    for (let i = 0; i < 100; i++) c.subir(`/autopilot/itens/beta/M.${i}`, { texto: 'x'.repeat(1000) }, T0)
    c.subir('/autopilot/inbox', { total: 1, gerado_em: 'a', grupos: [] }, T0)
    c.subir('/_leitura', { ultimo_tick: T0, dados_de: {} }, T0)
    const l = new Leitor(c)
    await l.ler('/autopilot/inbox')
    expect(c.bytesLidos()).toBeLessThan(500)
  })

  it('pedidos do mesmo instante viram UMA consulta', async () => {
    const c = banco()
    c.subir('/a', { v: 1 }, T0)
    c.subir('/b', { v: 2 }, T0)
    c.subir('/_leitura', { ultimo_tick: T0 }, T0)
    const l = new Leitor(c)
    await Promise.all([l.ler('/a'), l.ler('/b')])
    expect(c.chamadas.filter((x) => x.metodo === 'lerSnapshot')).toHaveLength(1)
  })

  it('o ciclo pergunta só atualizado_em e baixa só o que mudou', async () => {
    const c = banco()
    c.subir('/a', { v: 'a'.repeat(5000) }, T0)
    c.subir('/b', { v: 'b'.repeat(5000) }, T0)
    c.subir('/_leitura', { ultimo_tick: T0 }, T0)
    c.baterCoracao(T0)
    const l = new Leitor(c)
    await Promise.all([l.ler('/a'), l.ler('/b')])
    const antes = c.bytesLidos()
    expect(await l.atualizar()).toBe(true) // 1º ciclo: o batimento é novidade
    expect(await l.atualizar()).toBe(false) // nada mudou
    expect(c.bytesLidos()).toBe(antes) // zero byte de dados
    c.subir('/b', { v: 'novo' }, '2026-11-30T21:01:00-03:00')
    expect(await l.atualizar()).toBe(true)
    expect(c.bytesLidos()).toBeLessThan(antes + 100) // só a chave /b (pequena), não a /a
    expect(await l.ler('/b')).toMatchObject({ v: 'novo' })
  })

  it('só a _leitura andou: as horas mudam sem baixar a resposta de novo', async () => {
    const c = banco()
    c.subir('/autopilot/inbox', { gerado_em: 'velho', grupos: [] }, T0)
    c.subir('/_leitura', { ultimo_tick: '2026-11-30T20:00:00-03:00' }, T0)
    const l = new Leitor(c)
    expect(((await l.ler('/autopilot/inbox')) as { gerado_em: string }).gerado_em).toBe('2026-11-30T20:00:00-03:00')
    c.subir('/_leitura', { ultimo_tick: '2026-11-30T20:05:00-03:00' }, '2026-11-30T21:05:00-03:00')
    await l.atualizar()
    expect(((await l.ler('/autopilot/inbox')) as { gerado_em: string }).gerado_em).toBe('2026-11-30T20:05:00-03:00')
    expect(c.chamadas.filter((x) => x.metodo === 'lerSnapshot' && JSON.stringify(x.args).includes('inbox'))).toHaveLength(1)
  })

  it('chave que não existe vira ChaveAusente; se o PC apagar depois, a tela passa a dizer «só no PC»', async () => {
    const c = banco()
    c.subir('/_leitura', { ultimo_tick: T0 }, T0)
    c.subir('/autopilot/itens/beta/J.1', { ok: 1 }, T0)
    const l = new Leitor(c)
    await expect(l.ler('/autopilot/itens/beta/J.9')).rejects.toBeInstanceOf(ChaveAusente)
    await l.ler('/autopilot/itens/beta/J.1')
    c.apagar('/autopilot/itens/beta/J.1')
    await l.atualizar()
    await expect(l.ler('/autopilot/itens/beta/J.1')).rejects.toBeInstanceOf(ChaveAusente)
  })

  it('limpar() esquece tudo (sair da conta)', async () => {
    const c = banco()
    c.subir('/a', { v: 1 }, T0)
    c.subir('/_leitura', { ultimo_tick: T0 }, T0)
    const l = new Leitor(c)
    await l.ler('/a')
    l.limpar()
    c.apagar('/a')
    await expect(l.ler('/a')).rejects.toBeInstanceOf(ChaveAusente)
  })

  it('conta que não está em pessoas lê tudo vazio (a RLS)', async () => {
    const c = criarClienteFalso({ pessoas: [], sessao: SESSAO })
    c.subir('/a', { v: 1 }, T0)
    await expect(new Leitor(c).ler('/a')).rejects.toBeInstanceOf(ChaveAusente)
  })
})

describe('chave pública (🔒 o site recusa chave secreta)', () => {
  const jwt = (role: string) => {
    const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
    return `${b64({ alg: 'HS256' })}.${b64({ role })}.assinatura`
  }
  it('aceita publishable e JWT anon', () => {
    expect(validarChavePublica('sb_publishable_abc123').ok).toBe(true)
    expect(validarChavePublica(jwt('anon')).ok).toBe(true)
  })
  it('recusa sb_secret_ e service_role, com mensagem clara', () => {
    const a = validarChavePublica('sb_secret_abc123')
    const b = validarChavePublica(jwt('service_role'))
    expect(a.ok).toBe(false)
    expect(b.ok).toBe(false)
    expect(!a.ok && a.motivo).toMatch(/SECRETA/)
    expect(!b.ok && b.motivo).toMatch(/service_role/)
  })
  it('recusa chave vazia e endereço sem https', () => {
    expect(validarChavePublica('  ').ok).toBe(false)
    expect(validarEndereco('http://meu.supabase.co').ok).toBe(false)
    expect(validarEndereco('https://meu.supabase.co').ok).toBe(true)
    expect(validarEndereco('').ok).toBe(false)
  })
})

describe('clienteSupabase — peças puras', () => {
  it('lotes() mantém as chaves, em pedaços que cabem na URL', () => {
    const chaves = Array.from({ length: 300 }, (_, i) => `/autopilot/itens/beta/M.${i}`)
    const l = lotes(chaves)
    expect(l.flat()).toEqual(chaves)
    expect(Math.max(...l.map((x) => x.join(',').length))).toBeLessThan(4200)
  })
  it('traduz o erro: rede = resposta perdida (não definitivo); RLS e sessão são definitivos', () => {
    expect(traduzirErro(new TypeError('Failed to fetch'))).toMatchObject({ codigo: 'rede', definitivo: false })
    expect(traduzirErro({ message: 'new row violates row-level security policy', code: '42501' }, 403)).toMatchObject({ codigo: 'permissao', definitivo: true })
    expect(traduzirErro({ message: 'JWT expired' }, 401)).toMatchObject({ codigo: 'sessao' })
    expect(traduzirErro({ message: 'Invalid login credentials' }, 400)).toMatchObject({ codigo: 'credenciais' })
    expect(traduzirErro({ message: 'x' }, 429)).toMatchObject({ codigo: 'limite' })
  })
})

describe('clienteSupabase — conversa com o supabase-js (cliente de mentira da biblioteca)', () => {
  /** Grava cada chamada encadeada e responde {data, error} no fim; nada de rede. */
  function sbFalso(resposta: { data: unknown; error: unknown; status?: number }) {
    const chamadas: { tabela: string; passos: [string, unknown[]][] }[] = []
    const from = (tabela: string) => {
      const reg = { tabela, passos: [] as [string, unknown[]][] }
      chamadas.push(reg)
      const proxy: Record<string, unknown> = new Proxy(
        {},
        {
          get: (_a, nome: string) => {
            if (nome === 'then') return (ok: (r: unknown) => unknown) => Promise.resolve(resposta).then(ok)
            return (...args: unknown[]) => {
              reg.passos.push([nome, args])
              return proxy
            }
          },
        },
      )
      return proxy
    }
    return { sb: { from } as never, chamadas }
  }

  it('o INSERT manda SÓ as 6 colunas do contrato e devolve o id', async () => {
    const { criarClienteSupabase } = await import('./clienteSupabase.ts')
    const { sb, chamadas } = sbFalso({ data: { id: 42 }, error: null })
    const id = await criarClienteSupabase(sb).inserirComando({
      criado_por: 'u1',
      tipo: 'acao',
      nome: 'escrita_final_ok',
      projeto: 'gamma',
      item: 'H.009',
      args: {},
    })
    expect(id).toBe(42)
    expect(chamadas[0].tabela).toBe('comandos')
    const insert = chamadas[0].passos.find(([n]) => n === 'insert')!
    expect(Object.keys(insert[1][0] as object).sort()).toEqual(['args', 'criado_por', 'item', 'nome', 'projeto', 'tipo'])
    expect(chamadas[0].passos.map(([n]) => n)).toEqual(['insert', 'select', 'single'])
  })

  it('a leitura do snapshot pede só chave e atualizado_em no ciclo, e dados só ao baixar', async () => {
    const { criarClienteSupabase } = await import('./clienteSupabase.ts')
    const { sb, chamadas } = sbFalso({ data: [], error: null })
    const c = criarClienteSupabase(sb)
    await c.metaSnapshot(['/a'])
    await c.lerSnapshot(['/a'])
    expect(chamadas[0].passos[0]).toEqual(['select', ['chave,atualizado_em']])
    expect(chamadas[1].passos[0]).toEqual(['select', ['chave,dados,atualizado_em']])
  })

  it('erro do servidor vira ErroNuvem em português (definitivo)', async () => {
    const { criarClienteSupabase } = await import('./clienteSupabase.ts')
    const { sb } = sbFalso({ data: null, error: { message: 'new row violates row-level security policy', code: '42501' }, status: 403 })
    await expect(
      criarClienteSupabase(sb).inserirComando({ criado_por: 'u1', tipo: 'hub', nome: 'config', projeto: null, item: null, args: {} }),
    ).rejects.toMatchObject({ codigo: 'permissao', definitivo: true })
  })
})
