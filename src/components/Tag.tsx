export function Tag({
  children,
  active = false,
  onClick,
  count,
}: {
  children: React.ReactNode
  active?: boolean
  onClick?: () => void
  count?: number
}) {
  const Comp = onClick ? 'button' : 'span'
  return (
    <Comp
      onClick={onClick}
      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs transition-colors ${
        active
          ? 'bg-accent text-white'
          : 'bg-surface-2 text-muted hover:text-text'
      } ${onClick ? 'cursor-pointer' : ''}`}
    >
      <span className="opacity-60">#</span>
      {children}
      {count != null && <span className="opacity-60">{count}</span>}
    </Comp>
  )
}
