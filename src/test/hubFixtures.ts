import type { HubData, HubProject, HubTask } from '../lib/types.ts'

/** Fixture do EPIC 07: 1 negócio com 2 subprojetos, 1 oficina, 1 software, 1 máquina e 1 pausado. */
export function tk(projectId: string, projectName: string, i: number, over: Partial<HubTask> = {}): HubTask {
  return { id: `${projectId}:task:${i}`, title: `tarefa ${projectId} ${i}`, status: 'todo', projectId, projectName, ...over }
}

export function proj(over: Partial<HubProject> & { id: string; name: string }): HubProject {
  return {
    file: `${over.id}.md`,
    description: '',
    status: 'active',
    progress: 0,
    progressMode: 'auto',
    tags: [],
    links: [],
    tasks: [],
    hasHubBlock: true,
    lastTouched: Date.now(),
    warnings: [],
    filhos: [],
    ...over,
  }
}

export function fixture(): HubData {
  const garden = proj({
    id: 'garden',
    name: 'Garden',
    tipo: 'negocio',
    filhos: ['demo-site', 'garden-dashboard'],
    tags: ['garden'],
    tasks: [
      tk('garden', 'Garden', 0, { title: 'Cartazes 01-07', status: 'done', sub: 'Instagram' }),
      tk('garden', 'Garden', 1, { title: 'Workshop 2: deploy do dash', sub: 'Workshop 2' }),
      tk('garden', 'Garden', 2, { title: 'Mapear o funil' }),
    ],
  })
  const crm = proj({
    id: 'demo-site',
    name: 'Garden Shop',
    rotulo: 'Loja',
    pai: 'garden',
    tags: ['crm'],
    tasks: [
      tk('demo-site', 'Garden Shop', 0, { title: 'Religar o agendador' }),
      tk('demo-site', 'Garden Shop', 1, { title: 'Chave do Loja 2', due: '2020-01-01' }),
    ],
    links: [
      { id: 'demo-site:link:0', label: 'Loja no ar', url: 'https://crm.example.com', type: 'site', projectId: 'demo-site', projectName: 'Garden Shop', paiName: 'Garden' },
    ],
  })
  const dash = proj({
    id: 'garden-dashboard',
    name: 'Garden Dashboard',
    rotulo: 'Dashboard',
    pai: 'garden',
    tasks: [tk('garden-dashboard', 'Garden Dashboard', 0, { title: 'Deploy v1.10' })],
  })
  const narracao = proj({
    id: 'narracao',
    name: 'Narração — pipelines TTS',
    rotulo: 'Narração',
    tipo: 'oficina',
    usadaPor: ['garden'],
    tasks: [tk('narracao', 'Narração', 0)],
  })
  const finance = proj({ id: 'demo-fin', name: 'DEMO-FIN', tipo: 'software', tasks: [tk('demo-fin', 'DEMO-FIN', 0)] })
  const launchers = proj({ id: 'quick-launchers', name: 'Quick Launchers', tipo: 'maquina' })
  const kappa = proj({
    id: 'proj-kappa',
    name: 'CANAL-KAPPA',
    status: 'paused',
    tipo: 'negocio',
    pausadoDesde: '2026-10-11',
    docRetomada: 'CANAL-KAPPA/RETOMADA.md',
    tasks: [
      tk('proj-kappa', 'CANAL-KAPPA', 0, { title: 'pendência parada A', due: '2020-01-01' }),
      tk('proj-kappa', 'CANAL-KAPPA', 1, { title: 'pendência parada B' }),
    ],
  })
  return {
    generatedAt: '2026-11-04T12:00:00Z',
    memoryDir: 'x',
    sourceMtime: 0,
    schemaVersion: 2,
    projects: [garden, crm, dash, narracao, finance, launchers, kappa],
    reminders: [],
  }
}
