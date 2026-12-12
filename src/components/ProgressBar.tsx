import { motion } from 'framer-motion'

export function ProgressBar({
  value,
  mode = 'explicit',
  showLabel = true,
}: {
  value: number
  mode?: 'auto' | 'explicit'
  showLabel?: boolean
}) {
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
        <motion.div
          className="h-full rounded-full"
          style={{
            background: 'linear-gradient(90deg, var(--color-accent), var(--color-cyan))',
          }}
          initial={{ width: 0 }}
          animate={{ width: `${value}%` }}
          transition={{ duration: 0.5, ease: 'easeOut' }}
        />
      </div>
      {showLabel && (
        <span className="w-12 shrink-0 text-right text-xs tabular-nums text-muted">
          {value}%{mode === 'auto' && <span title="derivado das tasks"> ·a</span>}
        </span>
      )}
    </div>
  )
}
