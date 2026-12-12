import { useEffect, useState } from 'react'

/** Relógio que muda a cada `ms` (a idade na faixa e na lista anda sozinha, sem esperar a próxima leitura). Sem nuvem aqui: o hub local usa também. */
export function useAgora(ms = 15_000): number {
  const [agora, setAgora] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return agora
}
