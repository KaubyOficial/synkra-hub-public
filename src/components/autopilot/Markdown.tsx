import type { ReactNode } from 'react'

/** Markdown mínimo para o outline e os relatórios (títulos, tabela, lista, **negrito**, `código`). Monta
 *  elementos React — nunca HTML cru — então texto do arquivo não vira script na página. */
function inline(s: string, k: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g
  let ult = 0
  let m: RegExpExecArray | null
  let n = 0
  while ((m = re.exec(s))) {
    if (m.index > ult) out.push(s.slice(ult, m.index))
    const t = m[0]
    out.push(
      t.startsWith('**') ? (
        <strong key={`${k}-${n++}`}>{t.slice(2, -2)}</strong>
      ) : (
        <code key={`${k}-${n++}`} className="rounded bg-surface-2 px-1 text-[0.9em]">
          {t.slice(1, -1)}
        </code>
      ),
    )
    ult = m.index + t.length
  }
  if (ult < s.length) out.push(s.slice(ult))
  return out
}

const celulas = (ln: string) => ln.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
const separador = (ln: string) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(ln)

export function Markdown({ texto }: { texto: string }) {
  const linhas = texto.replace(/\r\n/g, '\n').split('\n')
  const blocos: ReactNode[] = []
  let i = 0
  let k = 0
  while (i < linhas.length) {
    const ln = linhas[i]
    if (!ln.trim()) {
      i++
      continue
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(ln)
    if (h) {
      const nivel = h[1].length
      const cls = ['text-lg font-bold', 'text-base font-semibold', 'text-sm font-semibold', 'text-sm font-medium'][nivel - 1]
      blocos.push(
        <p key={k++} className={`${cls} mt-3 mb-1`} role="heading" aria-level={nivel + 1}>
          {inline(h[2], `h${k}`)}
        </p>,
      )
      i++
      continue
    }
    if (ln.trim().startsWith('|')) {
      const tabela: string[] = []
      while (i < linhas.length && linhas[i].trim().startsWith('|')) tabela.push(linhas[i++])
      const corpo = tabela.filter((t) => !separador(t))
      const [cab, ...resto] = corpo
      blocos.push(
        <div key={k++} className="my-2 overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr>
                {celulas(cab).map((c, j) => (
                  <th key={j} className="border border-border bg-surface-2 px-2 py-1 text-left font-semibold">
                    {inline(c, `th${k}${j}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {resto.map((r, ri) => (
                <tr key={ri}>
                  {celulas(r).map((c, j) => (
                    <td key={j} className="border border-border px-2 py-1 align-top">
                      {inline(c, `td${k}${ri}${j}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      continue
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(ln)) {
      const itens: string[] = []
      while (i < linhas.length && /^\s*([-*]|\d+\.)\s+/.test(linhas[i])) {
        itens.push(linhas[i].replace(/^\s*([-*]|\d+\.)\s+/, ''))
        i++
      }
      blocos.push(
        <ul key={k++} className="my-1 list-disc space-y-0.5 pl-5 text-sm">
          {itens.map((t, j) => (
            <li key={j}>{inline(t, `li${k}${j}`)}</li>
          ))}
        </ul>,
      )
      continue
    }
    const par: string[] = []
    while (i < linhas.length && linhas[i].trim() && !/^(#{1,4}\s|\s*\||\s*([-*]|\d+\.)\s)/.test(linhas[i])) par.push(linhas[i++])
    blocos.push(
      <p key={k++} className="my-1 text-sm leading-relaxed">
        {inline(par.join(' '), `p${k}`)}
      </p>,
    )
  }
  return <div className="min-w-0">{blocos}</div>
}
