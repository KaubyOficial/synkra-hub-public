import type { ProjectStatus } from '../lib/types.ts'
import { STATUS_META } from '../lib/format.ts'

export function StatusBadge({ status }: { status: ProjectStatus | 'needs-hub' }) {
  const m = STATUS_META[status]
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium"
      style={{ color: m.color, background: `color-mix(in srgb, ${m.color} 14%, transparent)` }}
    >
      <span
        className="size-1.5 rounded-full"
        style={{ background: m.color }}
        aria-hidden
      />
      {m.label}
    </span>
  )
}
