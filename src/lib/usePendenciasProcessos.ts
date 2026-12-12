import { useMemo } from 'react'
import { ganchos } from './nuvem/ganchos.ts'
import { calcularProcessos, type ProcessosCalculados } from './processos.ts'
import { useAgora } from './useAgora.ts'

/**
 * A conta dos processos para a tela: o Início, o seletor «Alex | Sam | Empresa» e o quadro de tarefas do Placar leem
 * DAQUI — um só cálculo (`calcularProcessos`), um só relógio (o dia vira sozinho, no relógio de Brasília). `null` = ainda não
 * leu a tabela (ou hub local): as contas ficam só com a produção, sem zero inventado.
 */
export function usePendenciasProcessos(): ProcessosCalculados | null {
  const uso = ganchos.useProcessos()
  const agora = useAgora(60_000)
  return useMemo(() => (uso.processos && uso.feitos ? calcularProcessos(uso.processos, uso.feitos, agora) : null), [uso.processos, uso.feitos, agora])
}
