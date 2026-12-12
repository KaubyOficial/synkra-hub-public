/** A nota que no modo nuvem toma o lugar do que só existe no PC do Alex (log ao vivo, tempo do ciclo…). */
export function SoNoPc({ children, className = '' }: { children?: React.ReactNode; className?: string }) {
  return (
    <span className={`text-xs text-muted ${className}`} data-testid="so-no-pc">
      <span className="rounded bg-surface-2 px-1.5 py-0.5 font-medium">só no PC</span>
      {children ? <> {children}</> : null}
    </span>
  )
}
