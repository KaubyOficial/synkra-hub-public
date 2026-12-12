/**
 * surgical.ts — edição cirúrgica das tasks dentro do bloco `hub:` (EPIC 07 · 07.3).
 *
 * `replaceHubBlock` regrava o bloco inteiro (perde comentários e o estilo `{ … }` de uma linha).
 * Aqui só os bytes da task alvo mudam: as outras linhas do bloco, os comentários e a prosa ficam IDÊNTICOS.
 * Usa os offsets do parser `yaml` (node.range) para localizar a task; depois confere o resultado relendo o YAML
 * (as demais tasks têm de sair iguais) — se algo não bater, lança erro e o arquivo nem é gravado.
 */
import { isMap, isScalar, isSeq, parseDocument, Scalar, type Document, type YAMLMap } from 'yaml'
import { HUB_END, HUB_START } from './parse.ts'

export class SurgicalError extends Error {
  code: number
  constructor(message: string, code: number) {
    super(message)
    this.name = 'SurgicalError'
    this.code = code
  }
}

interface Body {
  start: number
  end: number
  text: string
}

function bodyOf(content: string): Body {
  const s = content.indexOf(HUB_START)
  const e = s === -1 ? -1 : content.indexOf(HUB_END, s)
  if (s === -1 || e === -1) throw new SurgicalError('bloco hub: ausente', 409)
  const start = s + HUB_START.length
  return { start, end: e, text: content.slice(start, e) }
}

function tasksOf(doc: Document.Parsed): unknown[] {
  const js = doc.toJS() as { tasks?: unknown } | null
  return Array.isArray(js?.tasks) ? (js.tasks as unknown[]) : []
}

function locate(body: string, idx: number): { doc: Document.Parsed; item: YAMLMap } {
  const doc = parseDocument(body)
  if (doc.errors.length) throw new SurgicalError(`YAML do bloco inválido: ${doc.errors[0].message}`, 409)
  const seq = doc.get('tasks', true)
  if (!isSeq(seq)) throw new SurgicalError('task não encontrada', 404)
  const item = seq.items[idx]
  if (!Number.isInteger(idx) || !item || !isMap(item) || !item.range) throw new SurgicalError('task não encontrada', 404)
  return { doc, item }
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** Remove a task `idx` do bloco: some a linha (ou as linhas) dela; nada mais muda. */
export function removeTaskSurgical(content: string, idx: number): string {
  const { start, end, text } = bodyOf(content)
  const { doc, item } = locate(text, idx)
  const range = item.range as [number, number, number]

  const lineStart = text.lastIndexOf('\n', range[0] - 1) + 1
  if (!/^[ \t]*-[ \t]*$/.test(text.slice(lineStart, range[0]))) {
    throw new SurgicalError('formato da task não suportado para remoção cirúrgica', 409)
  }
  let lineEnd = range[1]
  if (text[lineEnd - 1] !== '\n') {
    const nl = text.indexOf('\n', lineEnd)
    lineEnd = nl === -1 ? text.length : nl + 1
  }
  const nextBody = text.slice(0, lineStart) + text.slice(lineEnd)
  const next = content.slice(0, start) + nextBody + content.slice(end)

  // conferência: sem a task `idx`, o resto tem de ser igual
  const before = tasksOf(doc)
  const after = tasksOf(parseDocument(nextBody))
  const expected = before.filter((_, i) => i !== idx)
  if (!sameJson(after, expected)) throw new SurgicalError('remoção cirúrgica não bateu na conferência — arquivo intocado', 409)
  return next
}

/** Troca só o valor de `status` da task `idx` (ou acrescenta a chave quando a task não tem). */
export function setTaskStatusSurgical(content: string, idx: number, status: string): string {
  const { start, end, text } = bodyOf(content)
  const { doc, item } = locate(text, idx)
  const range = item.range as [number, number, number]

  const pair = item.items.find((p) => isScalar(p.key) && p.key.value === 'status')
  let nextBody: string
  if (pair && isScalar(pair.value) && pair.value.range) {
    const [vs, ve] = pair.value.range
    const v = pair.value as Scalar
    const lit =
      v.type === Scalar.QUOTE_DOUBLE ? `"${status}"` : v.type === Scalar.QUOTE_SINGLE ? `'${status}'` : status
    nextBody = vs === ve ? `${text.slice(0, vs)} ${lit}${text.slice(ve)}` : text.slice(0, vs) + lit + text.slice(ve)
  } else if (pair) {
    throw new SurgicalError('status da task em formato não suportado', 409)
  } else if (item.flow) {
    const last = item.items.at(-1)
    if (!last) {
      nextBody = text.slice(0, range[0]) + `{ status: ${status} }` + text.slice(range[1])
    } else {
      const tail = isScalar(last.value) && last.value.range ? last.value.range[1] : (last.value as { range?: number[] } | null)?.range?.[1]
      const at = tail ?? (last.key as { range?: number[] }).range?.[1]
      if (at == null) throw new SurgicalError('task em formato não suportado', 409)
      nextBody = text.slice(0, at) + `, status: ${status}` + text.slice(at)
    }
  } else {
    const lastPair = item.items.at(-1)
    const firstKey = item.items[0]?.key as { range?: number[] } | undefined
    const lastVal = (lastPair?.value ?? lastPair?.key) as { range?: number[] } | undefined
    if (!firstKey?.range || !lastVal?.range) throw new SurgicalError('task em formato não suportado', 409)
    const lineStart = text.lastIndexOf('\n', firstKey.range[0] - 1) + 1
    const indent = ' '.repeat(firstKey.range[0] - lineStart)
    const nl = text.indexOf('\n', lastVal.range[1])
    const at = nl === -1 ? text.length : nl
    nextBody = `${text.slice(0, at)}\n${indent}status: ${status}${text.slice(at)}`
  }

  const before = tasksOf(doc)
  const after = tasksOf(parseDocument(nextBody))
  const ok =
    after.length === before.length &&
    after.every((t, i) =>
      i === idx
        ? (t as { status?: unknown }).status === status && sameJson({ ...(t as object), status: 0 }, { ...(before[i] as object), status: 0 })
        : sameJson(t, before[i]),
    )
  if (!ok) throw new SurgicalError('troca de status não bateu na conferência — arquivo intocado', 409)
  return content.slice(0, start) + nextBody + content.slice(end)
}
