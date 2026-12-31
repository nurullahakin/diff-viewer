import { useEffect, useState } from 'react'
import type { MonacoDiffEditor } from '@monaco-editor/react'

type Group = { label: string; lines: string[] }

/** Sorts the non-blank lines by where they exist. Expects a whole-line diff. */
function getGroups(editor: MonacoDiffEditor): Group[] {
  const model = editor.getModel()
  const changes = editor.getLineChanges()
  if (!model || !changes) return []

  // Monaco sets the end line to 0 when that side has no lines in the change.
  const inLeftChange = (n: number) =>
    changes.some((c) => n >= c.originalStartLineNumber && n <= c.originalEndLineNumber)
  const inRightChange = (n: number) =>
    changes.some((c) => n >= c.modifiedStartLineNumber && n <= c.modifiedEndLineNumber)

  const left = model.original.getLinesContent()
  const right = model.modified.getLinesContent()
  const notBlank = (line: string) => line.trim() !== ''
  return [
    { label: 'Only in left', lines: left.filter((line, i) => notBlank(line) && inLeftChange(i + 1)) },
    { label: 'In both', lines: left.filter((line, i) => notBlank(line) && !inLeftChange(i + 1)) },
    { label: 'Only in right', lines: right.filter((line, i) => notBlank(line) && inRightChange(i + 1)) },
  ]
}

function CopyButton({ lines }: { lines: string[] }) {
  const [status, setStatus] = useState<string | null>(null)

  useEffect(() => {
    if (!status) return
    const timer = setTimeout(() => setStatus(null), 1500)
    return () => clearTimeout(timer)
  }, [status])

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      setStatus('Copied')
    } catch {
      setStatus('Failed')
    }
  }

  return (
    <button type="button" onClick={handleCopy} disabled={lines.length === 0}>
      {status ?? 'Copy'}
    </button>
  )
}

/** Keeps its own state: re-rendering App on every diff would reset the left editor's cursor. */
export function ListSummary({ editor }: { editor: MonacoDiffEditor | null }) {
  const [groups, setGroups] = useState<Group[]>([])

  useEffect(() => {
    const subscription = editor?.onDidUpdateDiff(() => setGroups(getGroups(editor)))
    return () => subscription?.dispose()
  }, [editor])

  return (
    <footer className="list-summary">
      {groups.map(({ label, lines }) => (
        <div key={label} className="list-summary-group">
          <span>
            {label}: {lines.length}
          </span>
          <CopyButton lines={lines} />
        </div>
      ))}
    </footer>
  )
}
