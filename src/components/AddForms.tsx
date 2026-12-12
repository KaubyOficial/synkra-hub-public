import { useState } from 'react'
import { api } from '../lib/api.ts'
import { useHubStore } from '../store/useHubStore.ts'

function HintDisabled({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-2 text-xs text-muted">
      {children} — requer <code>npm run hub</code> (write-back ativo).
    </p>
  )
}

export function AddTaskForm({ projectId, disabled }: { projectId: string; disabled?: boolean }) {
  const refresh = useHubStore((s) => s.refresh)
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [due, setDue] = useState('')
  const [busy, setBusy] = useState(false)

  if (disabled) return <HintDisabled>+ Adicionar task</HintDisabled>

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) return
    setBusy(true)
    try {
      await api.addTask({ projectId, title: title.trim(), status: 'todo', due: due || undefined })
      await refresh()
      setTitle('')
      setDue('')
      setOpen(false)
    } finally {
      setBusy(false)
    }
  }

  if (!open)
    return (
      <button onClick={() => setOpen(true)} className="mt-3 text-sm text-accent hover:underline">
        + Adicionar task
      </button>
    )

  return (
    <form onSubmit={submit} className="mt-3 flex flex-wrap gap-2">
      <input
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Nova task…"
        className="min-w-[180px] flex-1 rounded-lg border border-border bg-surface px-3 py-1.5 text-sm"
      />
      <input
        type="date"
        value={due}
        onChange={(e) => setDue(e.target.value)}
        className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm text-muted"
      />
      <button disabled={busy} className="rounded-lg bg-accent px-3 py-1.5 text-sm text-white disabled:opacity-50">
        {busy ? '…' : 'Add'}
      </button>
      <button type="button" onClick={() => setOpen(false)} className="px-2 text-sm text-muted">
        cancelar
      </button>
    </form>
  )
}

export function AddLinkForm({ projectId, disabled }: { projectId: string; disabled?: boolean }) {
  const refresh = useHubStore((s) => s.refresh)
  const [open, setOpen] = useState(false)
  const [label, setLabel] = useState('')
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)

  if (disabled) return <HintDisabled>+ Adicionar link</HintDisabled>

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!url.trim()) return
    setBusy(true)
    try {
      await api.addLink({ projectId, label: label.trim() || url.trim(), url: url.trim() })
      await refresh()
      setLabel('')
      setUrl('')
      setOpen(false)
    } finally {
      setBusy(false)
    }
  }

  if (!open)
    return (
      <button onClick={() => setOpen(true)} className="mt-3 text-sm text-accent hover:underline">
        + Adicionar link
      </button>
    )

  return (
    <form onSubmit={submit} className="mt-3 space-y-2">
      <input
        autoFocus
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        placeholder="Rótulo"
        className="w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-sm"
      />
      <input
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="https://…"
        className="w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-sm"
      />
      <div className="flex gap-2">
        <button disabled={busy} className="rounded-lg bg-accent px-3 py-1.5 text-sm text-white disabled:opacity-50">
          {busy ? '…' : 'Add'}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="px-2 text-sm text-muted">
          cancelar
        </button>
      </div>
    </form>
  )
}
