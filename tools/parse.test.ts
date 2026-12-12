import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse as parseYaml } from 'yaml'
import { buildHubData } from './sync.ts'
import {
  HubParseError,
  LOOP_PARA_PROJETO,
  autoProgress,
  deriveDescription,
  deriveName,
  extractHubBlock,
  foraDoHub,
  inferLinkType,
  modoWarnings,
  needsHubProject,
  normalizeProject,
  parseHubYaml,
  parseReminders,
  projetoDoLoop,
  resolveHierarchy,
  slugify,
} from './parse.ts'
import type { HubProject, HubTask } from '../src/lib/types.ts'

const ctx = (over = {}) => ({
  id: 'demo',
  file: 'demo.md',
  startLine: 3,
  fallbackName: 'Demo',
  description: 'desc',
  mtime: 1000,
  ...over,
})

describe('extractHubBlock', () => {
  it('extrai o YAML entre os marcadores', () => {
    const c = '# T\n\n<!-- hub:start -->\nstatus: active\n<!-- hub:end -->\nprosa'
    const b = extractHubBlock(c)
    expect(b?.yaml).toBe('status: active')
    expect(b?.startLine).toBe(3)
  })
  it('retorna null quando não há bloco', () => {
    expect(extractHubBlock('# T\nsó prosa')).toBeNull()
  })
  it('retorna null quando falta o marcador de fim', () => {
    expect(extractHubBlock('<!-- hub:start -->\nstatus: active')).toBeNull()
  })
})

describe('slugify', () => {
  it('normaliza acentos e separadores', () => {
    expect(slugify('Alfa_Beta')).toBe('alfa-beta')
    expect(slugify('Cinemática Órgão')).toBe('cinematica-orgao')
  })
})

describe('inferLinkType', () => {
  it('reconhece os tipos comuns pela URL', () => {
    expect(inferLinkType('https://youtu.be/abc')).toBe('youtube')
    expect(inferLinkType('https://docs.google.com/document/d/1')).toBe('doc')
    expect(inferLinkType('https://docs.google.com/spreadsheets/d/1')).toBe('sheet')
    expect(inferLinkType('https://forms.gle/x')).toBe('form')
    expect(inferLinkType('https://drive.google.com/file/d/1')).toBe('drive')
    expect(inferLinkType('https://github.com/a/b')).toBe('repo')
    expect(inferLinkType('https://example.com')).toBe('site')
    expect(inferLinkType('mailto:x')).toBe('other')
  })
})

describe('autoProgress', () => {
  const mk = (s: HubTask['status']): HubTask => ({ id: 'x', title: 't', status: s, projectId: 'p', projectName: 'P' })
  it('0 quando vazio', () => expect(autoProgress([])).toBe(0))
  it('arredonda o ratio done/total', () => {
    expect(autoProgress([mk('done'), mk('todo'), mk('todo')])).toBe(33)
    expect(autoProgress([mk('done'), mk('done')])).toBe(100)
  })
})

describe('normalizeProject', () => {
  it('normaliza um bloco válido e infere progresso auto', () => {
    const raw = parseHubYaml('status: active\ntags: [a, b]\ntasks:\n  - { title: x, status: done }\n  - { title: y, status: todo }', 'f', 1)
    const { project } = normalizeProject(raw, ctx())
    expect(project.status).toBe('active')
    expect(project.tags).toEqual(['a', 'b'])
    expect(project.progress).toBe(50)
    expect(project.progressMode).toBe('auto')
    expect(project.hasHubBlock).toBe(true)
  })

  it('honra progresso explícito', () => {
    const raw = parseHubYaml('status: wip\nprogress: 73', 'f', 1)
    const { project } = normalizeProject(raw, ctx())
    expect(project.progress).toBe(73)
    expect(project.progressMode).toBe('explicit')
  })

  it('clampa progresso fora de 0–100', () => {
    const { project } = normalizeProject(parseHubYaml('progress: 250', 'f', 1), ctx())
    expect(project.progress).toBe(100)
  })

  it('lança em status de projeto inválido', () => {
    expect(() => normalizeProject(parseHubYaml('status: bogus', 'f', 1), ctx())).toThrow(HubParseError)
  })

  it('lança em link sem url', () => {
    const raw = parseHubYaml('links:\n  - { label: x }', 'f', 1)
    expect(() => normalizeProject(raw, ctx())).toThrow(/sem url/)
  })

  it('lança em task sem title', () => {
    const raw = parseHubYaml('tasks:\n  - { status: todo }', 'f', 1)
    expect(() => normalizeProject(raw, ctx())).toThrow(/sem title/)
  })

  it('infere type de link ausente e gera warning', () => {
    const raw = parseHubYaml('links:\n  - { url: "https://youtu.be/x" }', 'f', 1)
    const { project } = normalizeProject(raw, ctx())
    expect(project.links[0].type).toBe('youtube')
    expect(project.warnings.some((w) => w.includes('inferido'))).toBe(true)
  })

  it('rebaixa status de task inválido para todo com warning', () => {
    const raw = parseHubYaml('tasks:\n  - { title: x, status: nope }', 'f', 1)
    const { project } = normalizeProject(raw, ctx())
    expect(project.tasks[0].status).toBe('todo')
    expect(project.warnings.some((w) => w.includes('status inválido'))).toBe(true)
  })

  it('ignora due não-ISO com warning', () => {
    const raw = parseHubYaml('tasks:\n  - { title: x, status: todo, due: "amanhã" }', 'f', 1)
    const { project } = normalizeProject(raw, ctx())
    expect(project.tasks[0].due).toBeUndefined()
    expect(project.warnings.some((w) => w.includes('due'))).toBe(true)
  })

  it('preserva due ISO', () => {
    const raw = parseHubYaml('tasks:\n  - { title: x, status: todo, due: 2026-07-01 }', 'f', 1)
    const { project } = normalizeProject(raw, ctx())
    expect(project.tasks[0].due).toBe('2026-07-01')
  })
})

describe('parseHubYaml', () => {
  it('lança HubParseError em YAML malformado', () => {
    expect(() => parseHubYaml('a:\n  - [unclosed', 'f', 9)).toThrow(HubParseError)
  })
  it('retorna {} para bloco vazio', () => {
    expect(parseHubYaml('', 'f', 1)).toEqual({})
  })
})

describe('needsHubProject', () => {
  it('cria placeholder sem bloco', () => {
    const p = needsHubProject(ctx())
    expect(p.hasHubBlock).toBe(false)
    expect(p.warnings[0]).toContain('sem bloco')
  })
})

describe('deriveName / deriveDescription', () => {
  it('usa o primeiro H1', () => {
    expect(deriveName('# Alfa Beta\ntexto', 'fb')).toBe('Alfa Beta')
  })
  it('cai no fallback sem H1', () => {
    expect(deriveName('sem titulo', 'fb')).toBe('fb')
  })
  it('prefere a description do frontmatter, ignorando name:/keys', () => {
    const c = '---\nname: slug-feio\ndescription: Resumo limpo do projeto.\n---\n\n# Título\n\nprosa.'
    expect(deriveDescription(c)).toBe('Resumo limpo do projeto.')
    expect(deriveName(c, 'fb')).toBe('Título')
  })
  it('pega o primeiro parágrafo de prosa, pulando heading/bloco/lista', () => {
    const c = '# T\n\n<!-- hub:start -->\nstatus: active\n<!-- hub:end -->\n\n> quote\n- item\n\nEste é o resumo real.'
    expect(deriveDescription(c)).toBe('Este é o resumo real.')
  })
})

describe('parseReminders', () => {
  const md = `# Memória

## Lembretes
> Protocolo: não contar como lembrete.

- **[2026-06-15]** Primeiro lembrete sobre [[omega]] importante.
  detalhe extra na mesma entrada.
- **[2026-06-16]** Segundo, ligado a projects/garden.md aqui.

## Próxima seção
- não é lembrete`

  it('extrai apenas os bullets de topo da seção, com data e projeto', () => {
    const r = parseReminders(md)
    expect(r).toHaveLength(2)
    expect(r[0].date).toBe('2026-06-15')
    expect(r[0].projectId).toBe('omega')
    expect(r[0].text).toContain('Primeiro lembrete')
    expect(r[1].projectId).toBe('garden')
    expect(r[1].date).toBe('2026-06-16')
  })

  it('ignora linhas de protocolo (>) e seções seguintes', () => {
    const r = parseReminders(md)
    expect(r.every((x) => !x.text.includes('Protocolo'))).toBe(true)
    expect(r.every((x) => !x.text.includes('não é lembrete'))).toBe(true)
  })
})

// ── EPIC 07 · 07.1: pai / tipo / usada_por / task.sub ────────────────────────

const norm = (id: string, yaml: string) =>
  normalizeProject(parseHubYaml(yaml, `${id}.md`, 1), ctx({ id, file: `${id}.md`, fallbackName: id.toUpperCase() })).project

describe('normalizeProject — campos do EPIC 07', () => {
  it('lê pai, tipo, rotulo, usada_por e task.sub', () => {
    const f = norm('proj-gamma', 'pai: Portfolio\nrotulo: GAMMA\ntasks:\n  - { title: x, status: todo, sub: " Produto 2 " }')
    expect(f.pai).toBe('portfolio') // slugify: "_" vira "-"
    expect(f.rotulo).toBe('GAMMA')
    expect(f.tasks[0].sub).toBe('Produto 2')
    expect(f.filhos).toEqual([])
    const o = norm('narracao', 'tipo: oficina\nusada_por: [omega, Portfolio]')
    expect(o.tipo).toBe('oficina')
    expect(o.usadaPor).toEqual(['omega', 'portfolio'])
  })

  it('task sem sub não carrega a chave', () => {
    expect('sub' in norm('a', 'tasks:\n  - { title: x }').tasks[0]).toBe(false)
  })

  it('tipo inválido e pai/usada_por mal formados falham alto', () => {
    expect(() => norm('a', 'tipo: projeto')).toThrow(/tipo inválido "projeto"/)
    expect(() => norm('a', 'pai: [x]')).toThrow(/pai deve ser/)
    expect(() => norm('a', 'tipo: oficina\nusada_por: omega')).toThrow(/usada_por deve ser uma lista/)
  })

  it('warnings: usada_por fora de oficina, tipo em subprojeto', () => {
    const a = norm('a', 'tipo: negocio\nusada_por: [b]')
    expect(a.usadaPor).toBeUndefined()
    expect(a.warnings.some((w) => w.includes('usada_por só vale'))).toBe(true)
    const b = norm('b', 'pai: a\ntipo: software')
    expect(b.warnings.some((w) => w.includes('subprojeto'))).toBe(true)
  })
})

describe('normalizeProject — pausado (EPIC 07 · 07.2)', () => {
  it('status paused guarda pausado_desde e doc_retomada', () => {
    const p = norm('kappa', 'status: paused\npausado_desde: 2026-10-11\ndoc_retomada: "CANAL-KAPPA/X.md"')
    expect(p.status).toBe('paused')
    expect(p.pausadoDesde).toBe('2026-10-11')
    expect(p.docRetomada).toBe('CANAL-KAPPA/X.md')
    expect(p.warnings).toEqual([])
  })
  it('paused sem doc_retomada avisa; data não-ISO é ignorada', () => {
    const p = norm('kappa', 'status: paused\npausado_desde: ontem')
    expect(p.pausadoDesde).toBeUndefined()
    expect(p.warnings.some((w) => w.includes('sem doc_retomada'))).toBe(true)
    expect(p.warnings.some((w) => w.includes('não-ISO'))).toBe(true)
  })
  it('pausado_desde/doc_retomada com outro status são ignorados com warning', () => {
    const p = norm('a', 'status: active\npausado_desde: 2026-10-11\ndoc_retomada: x.md')
    expect(p.pausadoDesde).toBeUndefined()
    expect(p.docRetomada).toBeUndefined()
    expect(p.warnings.some((w) => w.includes('só valem com status: paused'))).toBe(true)
  })
})

describe('resolveHierarchy', () => {
  const mk = (id: string, yaml = '') => norm(id, yaml)

  it('calcula filhos (ordem de entrada) e põe paiName nos links do filho', () => {
    const r = resolveHierarchy([
      mk('portfolio', 'name: Portfolio\ntipo: negocio'),
      mk('gamma', 'pai: portfolio\nlinks:\n  - { label: L, url: "https://x.com" }'),
      mk('alpha', 'pai: portfolio'),
      mk('solto', 'tipo: software'),
    ])
    expect(r.errors).toEqual([])
    const byId = Object.fromEntries(r.projects.map((p) => [p.id, p]))
    expect(byId['portfolio'].filhos).toEqual(['gamma', 'alpha'])
    expect(byId.solto.filhos).toEqual([])
    expect(byId.gamma.links[0].paiName).toBe('Portfolio')
  })

  it('pai inexistente é erro com o arquivo:linha do filho', () => {
    const r = resolveHierarchy([mk('a', 'pai: fantasma')], { a: 7 })
    expect(r.errors).toHaveLength(1)
    expect(r.errors[0]).toBeInstanceOf(HubParseError)
    expect(r.errors[0].message).toMatch(/a\.md:7 — pai "fantasma" não existe/)
    expect(r.projects[0].filhos).toEqual([])
  })

  it('pai de si mesmo e ciclo (a -> b -> a) são erros', () => {
    expect(resolveHierarchy([mk('a', 'pai: a')]).errors[0].message).toMatch(/ciclo: "a" é pai de si mesmo/)
    const r = resolveHierarchy([mk('a', 'pai: b'), mk('b', 'pai: a')])
    expect(r.errors).toHaveLength(2)
    expect(r.errors[0].message).toMatch(/ciclo de pai: a -> b -> a/)
    expect(r.projects.every((p) => p.filhos.length === 0)).toBe(true)
  })

  it('filho de filho é erro e diz para apontar direto para a raiz', () => {
    const r = resolveHierarchy([mk('raiz'), mk('meio', 'pai: raiz'), mk('folha', 'pai: meio')])
    expect(r.errors).toHaveLength(1)
    expect(r.errors[0].message).toMatch(/filho de filho: "folha" tem pai "meio", que já é filho de "raiz"/)
    // o filho válido continua ligado; o inválido não entra em `filhos`
    expect(r.projects.find((p) => p.id === 'raiz')!.filhos).toEqual(['meio'])
    expect(r.projects.find((p) => p.id === 'meio')!.filhos).toEqual([])
  })

  it('usada_por com id inexistente é erro', () => {
    const r = resolveHierarchy([mk('omega'), mk('narracao', 'tipo: oficina\nusada_por: [omega, garden-fantasma]')])
    expect(r.errors).toHaveLength(1)
    expect(r.errors[0].message).toMatch(/usada_por "garden-fantasma" não existe/)
  })

  it('sem pai/usada_por devolve a lista igual e sem erro', () => {
    const r = resolveHierarchy([mk('a'), mk('b')])
    expect(r.errors).toEqual([])
    expect(r.projects.map((p) => p.id)).toEqual(['a', 'b'])
  })
})

// ── EPIC 07 · 07.2: divergência com loops/_global.yaml › modos ──────────────

describe('modoWarnings (pausado × registro do autopilot)', () => {
  const P = (id: string, status: HubProject['status']) => ({ id, status })

  it('loop pausado e bloco diz outra coisa -> aviso no card do projeto', () => {
    const r = modoWarnings([P('demo-artigos', 'active')], { artigos: 'pausado' })
    expect(r.avisos.get('demo-artigos')?.[0]).toMatch(
      /loop "artigos" está em modo pausado .* bloco hub: diz status "active"/,
    )
    expect(r.semMapa).toEqual([])
  })

  it('bloco paused e o loop segue observar -> aviso no sentido contrário', () => {
    const r = modoWarnings([P('demo-artigos', 'paused')], { artigos: 'observar' })
    const msgs = r.avisos.get('demo-artigos')!
    expect(msgs).toHaveLength(1)
    expect(msgs[0]).toMatch(/bloco hub: diz status "paused", mas o loop "artigos" está em modo "observar"/)
  })

  it('concordando (pausado/paused, observar/active) não avisa', () => {
    const r = modoWarnings([P('demo-artigos', 'paused'), P('demo-tarefas', 'active')], { artigos: 'pausado', tarefas: 'observar' })
    expect(r.avisos.size).toBe(0)
  })

  it('loop sem projeto conhecido vai para semMapa; projeto ausente do hub é ignorado', () => {
    const r = modoWarnings([P('demo-tarefas', 'active')], { desconhecido: 'pausado', artigos: 'pausado' })
    expect(r.semMapa).toEqual(['desconhecido'])
    expect(r.avisos.size).toBe(0)
  })

  it('projetoDoLoop resolve o loop para o projeto do hub', () => {
    expect(projetoDoLoop('artigos')).toBe('demo-artigos')
    expect(projetoDoLoop('tarefas')).toBe('demo-tarefas')
    expect(projetoDoLoop('nada')).toBeNull()
  })

  it('deriva: todo loop do _global.yaml real tem projeto em LOOP_PARA_PROJETO', () => {
    const g = parseYaml(readFileSync(resolve(import.meta.dirname, '..', 'loops', '_global.yaml'), 'utf8')) as {
      modos: Record<string, string>
    }
    const semMapa = Object.keys(g.modos).filter((l) => !projetoDoLoop(l))
    expect(semMapa).toEqual([])
    expect(new Set(Object.values(LOOP_PARA_PROJETO)).size).toBe(Object.keys(LOOP_PARA_PROJETO).length)
  })
})

describe('buildHubData — hierarquia + divergência de ponta a ponta', () => {
  const montar = (arquivos: Record<string, string>, modos: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'hub-mem-'))
    mkdirSync(join(dir, 'projects'))
    for (const [f, c] of Object.entries(arquivos)) writeFileSync(join(dir, 'projects', f), c, 'utf8')
    const gy = join(dir, '_global.yaml')
    writeFileSync(gy, modos, 'utf8')
    return { dir, gy }
  }
  const bloco = (yaml: string) => `# T\n\n<!-- hub:start -->\n${yaml}\n<!-- hub:end -->\n`

  it('liga pai e filhos, avisa a divergência no card e devolve erros de hierarquia', () => {
    const { dir, gy } = montar(
      {
        'demo-site.md': bloco('status: active\ntipo: negocio'),
        'demo-filho.md': bloco('pai: demo-site'),
        'demo-artigos.md': bloco('status: active'), // loop artigos pausado, bloco active -> divergência
        'orfao.md': bloco('pai: fantasma'),
      },
      'modos:\n  artigos: pausado\n  tarefas: observar\n  loop_novo: observar\n',
    )
    try {
      const { data, errors, semMapa } = buildHubData(dir, { globalYaml: gy })
      const byId = Object.fromEntries(data.projects.map((p) => [p.id, p]))
      expect(byId['demo-site'].filhos).toEqual(['demo-filho'])
      expect(byId['demo-artigos'].warnings.some((w) => w.includes('modo pausado'))).toBe(true)
      expect(byId['demo-site'].warnings).toEqual([])
      expect(semMapa).toEqual(['loop_novo'])
      expect(errors.map((e) => e.message)).toEqual([expect.stringMatching(/orfao\.md:3 — pai "fantasma" não existe/)])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('sem _global.yaml não checa divergência (nada quebra)', () => {
    const { dir } = montar({ 'demo-artigos.md': bloco('status: active') }, '')
    try {
      const { data } = buildHubData(dir, { globalYaml: join(dir, 'nao-existe.yaml') })
      expect(data.projects[0].warnings).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// ── opt-out: `fora_do_hub: true` no bloco tira o arquivo do hub ──────────────

describe('foraDoHub (opt-out do hub)', () => {
  it('true -> true; false ou ausente -> false', () => {
    expect(foraDoHub(parseHubYaml('fora_do_hub: true', 'f', 1), 'f', 1)).toBe(true)
    expect(foraDoHub(parseHubYaml('fora_do_hub: false', 'f', 1), 'f', 1)).toBe(false)
    expect(foraDoHub(parseHubYaml('status: active', 'f', 1), 'f', 1)).toBe(false)
  })
  it('tipo não booleano falha alto com arquivo:linha', () => {
    expect(() => foraDoHub(parseHubYaml('fora_do_hub: "sim"', 'magos.md', 11), 'magos.md', 11)).toThrow(
      /magos\.md:11 — fora_do_hub deve ser true ou false/,
    )
  })
})

describe('buildHubData — fora_do_hub (ponta a ponta)', () => {
  const bloco = (yaml: string) => `# T\n\n<!-- hub:start -->\n${yaml}\n<!-- hub:end -->\n`
  const montar = (arquivos: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), 'hub-fora-'))
    mkdirSync(join(dir, 'projects'))
    for (const [f, c] of Object.entries(arquivos)) writeFileSync(join(dir, 'projects', f), c, 'utf8')
    return dir
  }

  it('fora_do_hub: true some da saída, sem needs-hub e sem erro; false/ausente continuam', () => {
    const dir = montar({
      'magos_e_pocoes.md': bloco('fora_do_hub: true'),
      'omega.md': bloco('status: active\nfora_do_hub: false'),
      'proj_kappa.md': bloco('status: active'),
      'sem_bloco.md': '# Sem bloco\n\nprosa.',
    })
    try {
      const { data, errors, foraDoHub: fora } = buildHubData(dir, { globalYaml: join(dir, 'nao-existe.yaml') })
      const ids = data.projects.map((p) => p.id).sort()
      expect(ids).toEqual(['omega', 'proj-kappa', 'sem-bloco'])
      expect(ids).not.toContain('magos-e-pocoes')
      expect(data.projects.find((p) => p.id === 'sem-bloco')!.hasHubBlock).toBe(false) // needs-hub continua existindo
      expect(data.projects.filter((p) => !p.hasHubBlock)).toHaveLength(1)
      expect(errors).toEqual([])
      expect(fora).toEqual(['magos-e-pocoes'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
