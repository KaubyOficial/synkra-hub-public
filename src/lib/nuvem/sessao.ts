import type { ClienteNuvem, Pessoa } from './tipos.ts'
import type { Leitor } from './leitor.ts'

/**
 * O cliente e o leitor da sessão em curso. Um só de cada, trocados quando alguém entra e apagados quando
 * sai. As funções de `src/lib/api.ts` e `autopilot.ts` (modo nuvem) pegam daqui; os testes colocam um falso.
 */
let cliente: ClienteNuvem | null = null
let leitor: Leitor | null = null
let pessoa: Pessoa | null = null

export function definirCliente(c: ClienteNuvem | null, l: Leitor | null) {
  cliente = c
  leitor = l
}

export function clienteAtual(): ClienteNuvem {
  if (!cliente) throw new Error('o site ainda não está conectado')
  return cliente
}

export function leitorAtual(): Leitor {
  if (!leitor) throw new Error('o site ainda não está conectado')
  return leitor
}

export function haCliente(): boolean {
  return cliente !== null
}

/** Quem está logado (e liberado em `pessoas`). A tela e a camada de pedidos leem daqui; só a store de sessão escreve. */
export function definirPessoa(p: Pessoa | null) {
  pessoa = p
}

export function pessoaDaSessao(): Pessoa | null {
  return pessoa
}
