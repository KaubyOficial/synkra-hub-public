/**
 * Story 08.5 — de QUEM é cada pendência, e o que cada pessoa lê na tela. Funções puras (testadas sem DOM).
 *
 * A regra «de quem é o item» mora no PC (`autopilot/pessoas.py › dono_do_item`) e sobe em cada item como `dono`. Aqui só
 * se LÊ esse campo: fatiar o inbox por dono, contar, escolher as palavras («você» / «Alex» / «Sam») e casar a conta
 * que entrou com a chave do PC (o id da pessoa) pelo NOME, sem depender de e-mail.
 */
import type { ApInbox, ApInboxGrupo, ApItem } from './autopilot.ts'
import config from '../../pessoas.json'

/** O id de uma pessoa (a chave que o PC sobe em `dono`): os de `pessoas.json`, que as migrations do Supabase repetem. */
export type PessoaChave = string
export type Dono = PessoaChave | 'terceiro' | 'maquina'
/** o que o seletor do Início escolhe */
export type Visao = PessoaChave | 'empresa'

// A interface é desenhada para DUAS pessoas (a lista de cada uma + «Empresa»): `pessoas.json` tem de trazer duas.
if (config.pessoas.length !== 2) throw new Error('pessoas.json: o site funciona com exatamente duas pessoas')
/** a pessoa `principal` do `pessoas.json`: dona das etapas `humano` e das paradas, e quem usa o hub local */
export const PESSOA_A: PessoaChave = config.principal
/** a outra pessoa */
export const PESSOA_B: PessoaChave = config.pessoas.map((p) => p.id).find((id) => id !== config.principal) as PessoaChave
export const PESSOAS_CHAVES: PessoaChave[] = [PESSOA_A, PESSOA_B]
export const NOME_PESSOA: Record<PessoaChave, string> = Object.fromEntries(config.pessoas.map((p) => [p.id, p.nome]))
/** os apelidos com que o registro (`quem:`) chama cada pessoa */
export const APELIDOS: Record<PessoaChave, string[]> = Object.fromEntries(config.pessoas.map((p) => [p.id, p.apelidos]))
export const NOME_A = NOME_PESSOA[PESSOA_A]
export const NOME_B = NOME_PESSOA[PESSOA_B]
export const VISOES: Visao[] = [PESSOA_A, PESSOA_B, 'empresa']
export const NOME_VISAO: Record<Visao, string> = { ...NOME_PESSOA, empresa: 'Empresa' }

/** Quem está olhando (`eu`) e o que o seletor mostra (`ver`). No hub local: sempre o Alex olhando a lista do Alex. */
export interface Olhar {
  /** modo nuvem (com login)? false = o hub local de sempre */
  nuvem: boolean
  /** a pessoa que entrou; null = conta que não casa com ninguém do PC (a tela abre na «Empresa») */
  eu: PessoaChave | null
  ver: Visao
}

export const OLHAR_LOCAL: Olhar = { nuvem: false, eu: PESSOA_A, ver: PESSOA_A }

/** Sem acento, minúsculas, só letras e dígitos separados por um espaço. */
export function normalizar(s: string): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .match(/[a-z0-9]+/g)
    ?.join(' ') ?? ''
}

/**
 * Que pessoa do PC é esta conta? Pelo PRIMEIRO NOME da linha de `pessoas` (sem acento nem caixa): «Alex», «o id» e
 * «Alex Rivera» são a mesma pessoa. Não depende do e-mail. Nome que não casa com ninguém (ou nenhuma conta) = `null` — a tela
 * abre na «Empresa» e avisa, nunca na pessoa errada.
 */
export function chaveDaPessoa(p: { nome: string } | null | undefined): PessoaChave | null {
  const primeiro = normalizar(p?.nome ?? '').split(' ')[0]
  return PESSOAS_CHAVES.find((c) => normalizar(NOME_PESSOA[c]) === primeiro) ?? null
}

/** A visão em que a tela abre para quem entrou: a lista dele/dela; conta sem par = «Empresa» (o padrão seguro). */
export function visaoInicial(eu: PessoaChave | null): Visao {
  return eu ?? 'empresa'
}

export function visaoValida(v: unknown): v is Visao {
  return typeof v === 'string' && (VISOES as string[]).includes(v)
}

/** O dono do item. Snapshot antigo (o PC ainda não manda `dono`): `dele` = Alex; o resto que espera gente = terceiro. */
export function donoDe(x: { dono?: Dono; dele?: boolean; de_terceiro?: boolean }): Dono {
  if (x.dono) return x.dono
  if (x.dele) return PESSOA_A
  return x.de_terceiro ? 'terceiro' : 'maquina'
}

/** O dono por extenso (o mapa e a coluna do celular): «Alex», «Sam», «terceiro: <quem>», «automático». */
export function rotuloDono(dono: Dono, quem?: string | null): string {
  if (dono === PESSOA_A || dono === PESSOA_B) return NOME_PESSOA[dono]
  if (dono === 'terceiro') return quem ? `terceiro: ${quem}` : 'terceiro'
  return 'automático'
}

/** O dono de uma ETAPA do mapa (o PC manda `dono`; fixture/PC antigo: o ator decide, `terceiro` com `quem` = terceiro). */
export function donoDoNo(n: { dono?: Dono; ator: string | null; fim?: boolean; quem?: string | null }): Dono {
  if (n.dono) return n.dono
  if (n.fim || !n.ator) return 'maquina'
  if (n.ator === 'humano') return PESSOA_A
  return n.ator === 'terceiro' && n.quem ? 'terceiro' : 'maquina'
}

/** Como o texto chama o dono de algo para QUEM LÊ: «você» se é ele mesmo, senão o nome («Alex», «Sam», «terceiro»). */
export function palavraDoDono(dono: Dono, o: Olhar): string {
  if (!o.nuvem) return 'você'
  if (dono === PESSOA_A || dono === PESSOA_B) return dono === o.eu ? 'você' : NOME_PESSOA[dono]
  return dono === 'terceiro' ? 'terceiro' : 'ninguém'
}

/** «3 seus» / «3 de Alex» / «3 esperando gente»: o resumo do ramo recolhido no mapa do celular. */
export function rotuloSeus(n: number, o: Olhar): string {
  if (!o.nuvem || o.ver === o.eu) return `${n} seu(s)`
  return o.ver === 'empresa' ? `${n} esperando gente` : `${n} de ${NOME_PESSOA[o.ver]}`
}

/** O que o botão «só os meus» do mapa diz para esta visão. */
export function rotuloSoMeus(o: Olhar): { rotulo: string; dica: string } {
  if (!o.nuvem || o.ver === o.eu) return { rotulo: 'só os meus', dica: 'itens que esperam você' }
  if (o.ver === 'empresa') return { rotulo: 'só os com gente', dica: 'itens que esperam alguém (Alex, Sam ou terceiro)' }
  return { rotulo: `só os de ${NOME_PESSOA[o.ver]}`, dica: `itens que esperam ${NOME_PESSOA[o.ver]}` }
}

/** A pessoa cuja lista a tela mostra (null na «Empresa»). */
export function pessoaDaVisao(o: Olhar): PessoaChave | null {
  return o.ver === 'empresa' ? null : o.ver
}

/** Quem lê é o Alex (o hub local, ou o Alex logado): os textos ficam como sempre foram. */
export function souPersonA(o: Olhar): boolean {
  return !o.nuvem || o.eu === PESSOA_A
}

/** «você» quando a lista é de quem lê; senão o nome. Empresa: «gente». */
export function palavraDaVisao(o: Olhar): string {
  if (o.ver === 'empresa') return 'gente'
  return o.ver === o.eu || !o.nuvem ? 'você' : NOME_PESSOA[o.ver]
}

/** O título da lista do Início: «Esperando você», «Esperando Alex», «Esperando na empresa». */
export function tituloEsperando(o: Olhar): string {
  return o.ver === 'empresa' ? 'Esperando na empresa' : `Esperando ${palavraDaVisao(o)}`
}

/** O item/ficha espera alguém QUE ESTA VISÃO MOSTRA? (hub local: `dele`, como sempre). */
export function esperaNaVisao(x: { dono?: Dono; dele: boolean; de_terceiro?: boolean }, o: Olhar): boolean {
  if (!o.nuvem) return x.dele
  const d = donoDe(x)
  return o.ver === 'empresa' ? d !== 'maquina' : d === o.ver
}

/** Verdadeiro se algum item do inbox já traz `dono` (o PC com a 08.5 enviou). Inbox vazio conta como «sim». */
export function inboxTemDono(inbox: ApInbox): boolean {
  const itens = itensDoInbox(inbox)
  return itens.length === 0 || itens.some((i) => i.dono !== undefined)
}

/** Todo item que ESPERA GENTE (a lista «Ninguém roda» não conta), uma vez cada. */
export function itensDoInbox(inbox: ApInbox): ApItem[] {
  return inbox.grupos.flatMap((g) => g.etapas.filter((e) => !e.sem_dono).flatMap((e) => e.itens))
}

export interface ContagemInbox {
  /** uma contagem por id de pessoa (`pessoas.json`) */
  [dono: string]: number
  terceiro: number
  /** a «Empresa»: a soma das duas pessoas + os terceiros */
  total: number
}

/** `semParados`: a tabela de contagens por projeto tem a coluna «parados» à parte (a parada é sempre do Alex). */
export function contarItens(itens: ApItem[], semParados = false): ContagemInbox {
  const c: ContagemInbox = { [PESSOA_A]: 0, [PESSOA_B]: 0, terceiro: 0, total: 0 }
  for (const it of itens) {
    if (semParados && it.parada) continue
    const d = donoDe(it)
    if (d !== 'maquina') {
      c[d] += 1
      c.total += 1
    }
  }
  return c
}

export function contarInbox(inbox: ApInbox): ContagemInbox {
  return contarItens(itensDoInbox(inbox))
}

/** As contagens de UM projeto (o grupo do inbox). */
export function contarGrupo(g: ApInboxGrupo, semParados = false): ContagemInbox {
  return contarItens(
    g.etapas.filter((e) => !e.sem_dono).flatMap((e) => e.itens),
    semParados,
  )
}

/**
 * O inbox como a lista de UMA PESSOA o vê: o que é dela conta como «esperando» (`total`), o resto é «com outra pessoa»
 * (`terceiros`) e vem com o nome de quem está com ele em `quem` («Alex»). Para o Alex devolve o inbox do PC SEM mexer
 * (os números e o texto são os de hoje, byte a byte).
 */
export function inboxDaPessoa(inbox: ApInbox, pessoa: PessoaChave): ApInbox {
  if (pessoa === PESSOA_A) return inbox
  let total = 0
  let terceiros = 0
  const grupos: ApInboxGrupo[] = inbox.grupos.map((g) => {
    let gt = 0
    let gx = 0
    const etapas = g.etapas.map((e) => {
      if (e.sem_dono) return e
      const itens = e.itens.map((it) => {
        const d = donoDe(it)
        if (d === pessoa) {
          gt += 1
          return it.de_terceiro ? { ...it, de_terceiro: false } : it
        }
        gx += 1
        return { ...it, de_terceiro: true, quem: d === 'terceiro' ? it.quem : rotuloDono(d, it.quem) }
      })
      const dela = itens.length > 0 && itens.every((it) => donoDe(it) === pessoa)
      const dono = itens.length ? donoDe(itens[0]) : 'maquina'
      return {
        ...e,
        itens,
        terceiro: !dela,
        quem: dela ? null : dono === 'terceiro' ? (e.quem ?? null) : rotuloDono(dono, e.quem),
      }
    })
    etapas.sort((a, b) => Number(!!a.terceiro) - Number(!!b.terceiro))
    total += gt
    terceiros += gx
    return { ...g, total: gt, terceiros: gx, etapas }
  })
  return { ...inbox, total, terceiros, grupos }
}

/**
 * Só os itens de UM dono (a «Empresa» mostra cada um uma vez, agrupado por pessoa). Os de «Ninguém roda» ficam de fora
 * (não esperam ninguém); projeto sem item daquele dono some. Flags de cada item: relativos a esse dono.
 */
export function fatiaDoDono(inbox: ApInbox, dono: Dono): ApInbox {
  const base = dono === PESSOA_A || dono === PESSOA_B ? inboxDaPessoa(inbox, dono) : inbox
  const grupos: ApInboxGrupo[] = []
  for (const g of base.grupos) {
    const etapas = g.etapas
      .filter((e) => !e.sem_dono)
      .map((e) => ({ ...e, itens: e.itens.filter((it) => donoDe(it) === dono) }))
      .filter((e) => e.itens.length > 0)
    if (!etapas.length) continue
    const n = etapas.reduce((s, e) => s + e.itens.length, 0)
    grupos.push({ ...g, total: n, terceiros: 0, sem_dono: 0, erro: null, etapas })
  }
  const n = grupos.reduce((s, g) => s + g.total, 0)
  return { ...inbox, total: n, terceiros: 0, sem_dono: 0, com_erro: [], grupos }
}

/** Só a lista «Ninguém roda» (fora da conta de qualquer pessoa). */
export function soNinguemRoda(inbox: ApInbox): ApInbox {
  const grupos = inbox.grupos
    .map((g) => ({ ...g, etapas: g.etapas.filter((e) => e.sem_dono) }))
    .filter((g) => g.etapas.length > 0)
  return { ...inbox, grupos }
}
