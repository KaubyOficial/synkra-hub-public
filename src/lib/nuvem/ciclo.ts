import { useAutopilotStore } from '../../store/useAutopilotStore.ts'
import { useHubStore } from '../../store/useHubStore.ts'
import { useNuvemStore, type Pulso } from '../../store/useNuvemStore.ts'
import { useComandosStore, estaAberto, soEsperaOPc } from './comandos.ts'
import { useLinksStore } from './links.ts'
import { leitorAtual, haCliente } from './sessao.ts'
import { ErroNuvem } from './tipos.ts'

/**
 * O relógio do modo nuvem: a cada 20 s pergunta ao banco o que mudou (leitor.ts) e atualiza as telas;
 * enquanto há pedido na fila, olha só o andamento dos pedidos a cada 5 s. Aba escondida = nada é pedido.
 */

export const CICLO_MS = 20_000
export const CICLO_PEDIDOS_MS = 5_000

let rodando: Promise<void> | null = null

/** O PC parece ligado? (o mesmo corte de 3 min da faixa do topo.) Aprovação guardada com o PC LIGADO anda em segundos: vale o ciclo curto. */
function pcParecePresente(): boolean {
  const visto = useNuvemStore.getState().pulso?.visto_em
  const t = visto ? Date.parse(visto) : NaN
  return !Number.isNaN(t) && Date.now() - t <= 3 * 60_000
}

async function lerPulso(): Promise<Pulso> {
  const leitor = leitorAtual()
  const [leitura, bat] = await Promise.all([leitor.leitura(), leitor.batimento()])
  return {
    temBatimento: !!bat,
    visto_em: bat?.visto_em ?? null,
    ultimo_tick: leitura?.ultimo_tick ?? null,
    pausado: bat ? bat.daemon === 'pausado' : !!leitura?.pausado,
    donos_aviso: leitura?.donos_aviso ?? null,
  }
}

function tratar(e: unknown) {
  const nuvem = useNuvemStore.getState()
  if (e instanceof ErroNuvem && e.codigo === 'sessao') {
    nuvem.sessaoExpirou()
    return
  }
  nuvem.definirConexao(false)
}

/** Um ciclo completo: dados do PC + pedidos. Chamadas juntas viram uma só. */
export function atualizarTudo(): Promise<void> {
  if (!haCliente() || useNuvemStore.getState().status !== 'ok') return Promise.resolve()
  if (!rodando) {
    rodando = (async () => {
      try {
        const mudou = await leitorAtual().atualizar()
        await useComandosStore.getState().atualizar()
        void useLinksStore.getState().renovar() // só lê de novo o que venceu (5 min); nunca atrapalha o ciclo
        useNuvemStore.getState().definirConexao(true)
        if (mudou) {
          useNuvemStore.getState().definirPulso(await lerPulso())
          await Promise.all([useAutopilotStore.getState().carregar(), useHubStore.getState().refresh()])
        }
      } catch (e) {
        tratar(e)
      } finally {
        rodando = null
      }
    })()
  }
  return rodando
}

/** Logo depois de um clique próprio: não espera os 20 s. */
export function atualizarAgora(): Promise<void> {
  return atualizarTudo()
}

/** Só o andamento dos pedidos (barato): enquanto há pedido aberto. */
async function atualizarPedidos() {
  try {
    const antes = useComandosStore.getState().lista
    await useComandosStore.getState().atualizar()
    const depois = useComandosStore.getState().lista
    // um pedido terminou: a leitura do PC pode ter mudado — vale puxar já
    const terminou = Object.values(depois).some((c) => !estaAberto(c) && antes[c.id] && estaAberto(antes[c.id]))
    if (terminou) await atualizarTudo()
  } catch (e) {
    tratar(e)
  }
}

/** Liga os relógios. Devolve a função que desliga (ao sair da conta). */
export function iniciarCiclo(): () => void {
  const visivel = () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
  void atualizarTudo()
  const geral = setInterval(() => {
    if (visivel()) void atualizarTudo()
  }, CICLO_MS)
  const pedidos = setInterval(() => {
    if (!visivel()) return
    // (a aprovação guardada que só espera o PC ligar — e o PC está mesmo fora — não pede o ciclo de 5 s: o de 20 s a acompanha)
    const pcFora = !pcParecePresente()
    if (Object.values(useComandosStore.getState().lista).some((c) => estaAberto(c) && !(pcFora && soEsperaOPc(c)))) void atualizarPedidos()
  }, CICLO_PEDIDOS_MS)
  const aoVoltar = () => {
    if (visivel()) void atualizarTudo()
  }
  document.addEventListener('visibilitychange', aoVoltar)
  return () => {
    clearInterval(geral)
    clearInterval(pedidos)
    document.removeEventListener('visibilitychange', aoVoltar)
  }
}
