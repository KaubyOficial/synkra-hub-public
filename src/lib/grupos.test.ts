import { describe, expect, it } from 'vitest'
import {
  childrenOf,
  gridRoots,
  gridSections,
  labelOf,
  oficinasQueUsa,
  openTaskCount,
  parentOf,
  rolledProgress,
  rolledTags,
  rolledTasks,
  taskGroups,
  usadaPorProjetos,
} from './grupos.ts'
import { fixture, proj, tk } from '../test/hubFixtures.ts'

describe('grupos — pai → filhos (EPIC 07 · 07.1)', () => {
  const { projects } = fixture()
  const garden = projects.find((p) => p.id === 'garden')!

  it('grade = só raiz; sections separa negócios/oficina/software/máquina e põe pausado à parte', () => {
    const roots = gridRoots(projects)
    expect(roots.map((p) => p.id)).toEqual(['garden', 'narracao', 'demo-fin', 'quick-launchers', 'proj-kappa'])
    const s = gridSections(roots)
    expect(s.negocios.map((p) => p.id)).toEqual(['garden'])
    expect(s.oficinas.map((p) => p.id)).toEqual(['narracao'])
    expect(s.softwares.map((p) => p.id)).toEqual(['demo-fin'])
    expect(s.maquina.map((p) => p.id)).toEqual(['quick-launchers'])
    expect(s.pausados.map((p) => p.id)).toEqual(['proj-kappa']) // pausado nunca fica na faixa do tipo
    expect(s.semTipo).toEqual([])
  })

  it('raiz sem tipo cai em semTipo', () => {
    expect(gridSections([proj({ id: 'x', name: 'X' })]).semTipo.map((p) => p.id)).toEqual(['x'])
  })

  it('soma as tasks abertas do pai + filhos; cada task conta uma vez', () => {
    // garden: 2 abertas próprias (1 feita fora) + crm 2 + dash 1 = 5
    expect(openTaskCount(projects, garden)).toBe(5)
    const ids = rolledTasks(projects, garden).map((t) => t.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('filho pausado sai da soma e do agrupamento', () => {
    const ps = projects.map((p) => (p.id === 'garden-dashboard' ? { ...p, status: 'paused' as const } : p))
    const m = ps.find((p) => p.id === 'garden')!
    expect(openTaskCount(ps, m)).toBe(4)
    expect(taskGroups(ps, m).some((g) => g.childId === 'garden-dashboard')).toBe(false)
  })

  it('progresso do pai vem de pai+filhos; explícito vence; sem filhos usa o próprio', () => {
    // done 1 de 6 tasks
    expect(rolledProgress(projects, garden)).toBe(17)
    expect(rolledProgress(projects, { ...garden, progressMode: 'explicit', progress: 40 })).toBe(40)
    const crm = projects.find((p) => p.id === 'demo-site')!
    expect(rolledProgress(projects, { ...crm, progress: 33 })).toBe(33)
    expect(rolledProgress(projects, { ...garden, tasks: [], filhos: [] , progress: 9 })).toBe(9)
  })

  it('taskGroups: Próprias, uma seção por sub e uma por filho', () => {
    const g = taskGroups(projects, garden)
    expect(g.map((x) => x.label)).toEqual(['Próprias', 'Instagram', 'Workshop 2', 'Loja', 'Dashboard'])
    expect(g.find((x) => x.label === 'Loja')?.childId).toBe('demo-site')
    expect(g.find((x) => x.label === 'Workshop 2')?.tasks).toHaveLength(1)
  })

  it('oficina × negócio: "usa" e "usada por"', () => {
    expect(oficinasQueUsa(projects, garden).map(labelOf)).toEqual(['Narração'])
    const nar = projects.find((p) => p.id === 'narracao')!
    expect(usadaPorProjetos(projects, nar).map((p) => p.id)).toEqual(['garden'])
    expect(usadaPorProjetos(projects, { usadaPor: ['fantasma'] })).toEqual([])
  })

  it('childrenOf/parentOf/rolledTags', () => {
    expect(childrenOf(projects, garden).map((p) => p.id)).toEqual(['demo-site', 'garden-dashboard'])
    expect(parentOf(projects, projects.find((p) => p.id === 'demo-site')!)?.id).toBe('garden')
    expect(parentOf(projects, garden)).toBeUndefined()
    expect(rolledTags(projects, garden).sort()).toEqual(['crm', 'garden'])
    expect(childrenOf(projects, { filhos: undefined as unknown as string[] })).toEqual([])
  })

  it('tk() gera ids estáveis por índice (contrato do write-back)', () => {
    expect(tk('a', 'A', 3).id).toBe('a:task:3')
  })
})
