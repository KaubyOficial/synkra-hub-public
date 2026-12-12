/**
 * Story 08.5 (e) — tarefa que o site não edita. O PC sobe o `hub-data.json` pela saída única (`nuvem.limpar_saida`): URL no
 * título vira «‹link›», segredo vira «‹oculto›», id de planilha «‹planilha›». O pedido de editar leva o título que quem
 * clicou VIA (`titulo_esperado`) e o PC o compara com o do arquivo: sempre diferente, sempre recusado («a lista mudou desde
 * o clique»). Em vez de deixar o clique falhar, o site desliga a edição dessas tarefas e diz «só no PC». A checagem do PC
 * não muda.
 *
 * Como reconhecer, sem chute: o PC marca `tituloAlterado: true` na tarefa (ele sabe, porque comparou); e, de reserva (PC
 * antigo que ainda não marca), as marcas que a saída deixa no texto.
 */
import { MODO_NUVEM } from './modo.ts'
import type { HubTask } from './types.ts'

/** As marcas que `nuvem.limpar_saida` e `segredo.redigir` deixam no lugar do que removem. */
export const MARCAS_DE_SAIDA = ['‹link›', '‹oculto›', '‹planilha›', '‹credencial›']

export function tituloAlterado(t: { title: string; tituloAlterado?: boolean }): boolean {
  return t.tituloAlterado === true || MARCAS_DE_SAIDA.some((m) => t.title.includes(m))
}

/** Online e com o título alterado: o site não edita esta tarefa. No hub local nunca (o título é o do arquivo). */
export function somenteNoPc(t: Pick<HubTask, 'title' | 'tituloAlterado'>): boolean {
  return MODO_NUVEM && tituloAlterado(t)
}
