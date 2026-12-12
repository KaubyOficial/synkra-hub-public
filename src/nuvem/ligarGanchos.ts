import { useEffect, useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useComandosStore } from '../lib/nuvem/comandos.ts'
import { useDonosNuvem } from '../lib/nuvem/donosDados.ts'
import { useProcessosNuvem } from '../lib/nuvem/processosDados.ts'
import type { ProcessosUso } from '../lib/processos.ts'
import type { DonosUso } from '../lib/donos.ts'
import { ganchos } from '../lib/nuvem/ganchos.ts'
import { useResolvedorDeLinksDoHub } from '../lib/nuvem/links.ts'
import { useVisaoStore } from '../lib/nuvem/visaoStore.ts'
import { chaveDaPessoa, visaoInicial, type Olhar, PESSOA_A } from '../lib/pessoa.ts'
import { useNuvemStore } from '../store/useNuvemStore.ts'

/**
 * Troca os ganchos «vazios» do hub local pelos de verdade (a fila de pedidos e as pessoas). A raiz do modo
 * nuvem chama isto ANTES de desenhar a primeira tela.
 */
export function ligarGanchos() {
  ganchos.usePedidos = () => useComandosStore(useShallow((s) => Object.values(s.lista).sort((a, b) => a.id - b.id)))
  ganchos.useIncertos = () => useComandosStore(useShallow((s) => Object.keys(s.incertos)))
  ganchos.useEnderecoDeLink = useResolvedorDeLinksDoHub
  ganchos.usePessoas = () => {
    const euId = useNuvemStore((s) => s.pessoa?.id ?? null)
    const pessoas = useNuvemStore((s) => s.pessoas)
    return { euId, pessoas }
  }
  // 08.5: quem entrou (casado com o id da pessoa pelo NOME, sem e-mail) e a lista que o seletor mostra. Conta sem par =
  // «Empresa». A escolha lembrada só vale para a mesma conta.
  ganchos.useOlhar = (): Olhar => {
    const pessoa = useNuvemStore((s) => s.pessoa)
    const lembrada = useVisaoStore((s) => s.lembrada)
    const eu = chaveDaPessoa(pessoa)
    const ver = lembrada && pessoa && lembrada.pessoa === pessoa.id ? lembrada.ver : visaoInicial(eu)
    return useMemo(() => ({ nuvem: true, eu, ver }), [eu, ver])
  }
  // 09.2: a troca de dono por etapa, direto do banco (nunca pelo PC); relê a cada 30 s enquanto o mapa está aberto
  ganchos.useDonos = (): DonosUso => {
    const d = useDonosNuvem()
    const olhar = ganchos.useOlhar()
    const pessoas = useNuvemStore((s) => s.pessoas)
    const euId = useNuvemStore((s) => s.pessoa?.id ?? null)
    const pausado = useNuvemStore((s) => !!s.pulso?.pausado)
    useEffect(() => {
      const solta = useDonosNuvem.getState().usar()
      void useDonosNuvem.getState().carregar()
      const relogio = setInterval(() => {
        if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void useDonosNuvem.getState().carregar()
      }, 30_000)
      return () => {
        clearInterval(relogio)
        solta()
      }
    }, [])
    return useMemo(
      () => ({
        linhas: d.linhas,
        erroLeitura: d.erroLeitura,
        nomes: Object.fromEntries(pessoas.map((p) => [p.id, p.nome])),
        eu: olhar.eu ?? PESSOA_A,
        daemonPausado: pausado,
        gravar: (pedido) => d.gravar(euId, pedido),
        voltarAoPadrao: d.voltarAoPadrao,
        recarregar: d.carregar,
        avisarDivergentes: d.avisarDivergentes,
      }),
      [d, pessoas, euId, olhar.eu, pausado],
    )
  }
  // 09.5: os processos da empresa, direto do banco (nunca pelo PC). Um só relógio de 30 s para todas as telas que usam.
  ganchos.useProcessos = (): ProcessosUso => {
    const d = useProcessosNuvem()
    const olhar = ganchos.useOlhar()
    const pessoas = useNuvemStore((s) => s.pessoas)
    const euId = useNuvemStore((s) => s.pessoa?.id ?? null)
    useEffect(() => useProcessosNuvem.getState().usar(), [])
    return useMemo(
      () => ({
        disponivel: true,
        processos: d.processos,
        feitos: d.feitos,
        erroLeitura: d.erroLeitura,
        nomes: Object.fromEntries(pessoas.map((p) => [p.id, p.nome])),
        eu: olhar.eu,
        criar: d.criar,
        mudar: d.mudar,
        apagar: d.apagar,
        marcarFeito: (id, periodo, nota) => d.marcarFeito(euId, id, periodo, nota),
        desmarcarFeito: d.desmarcarFeito,
        marcarParou: d.marcarParou,
        recarregar: d.carregar,
      }),
      [d, pessoas, euId, olhar.eu],
    )
  }
}
