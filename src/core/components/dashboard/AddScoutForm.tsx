import { useState } from "react"
import { Button } from "@/core/components/ui/button"
import { Input } from "@/core/components/ui/input"
import { MAX_SCOUT_NAME_LENGTH } from "@/core/sync/canonicalDocumentIdentity"

interface AddScoutFormProps {
  onAdd: (name: string) => Promise<void>
  onCancel: () => void
  initialValue?: string
}

export function AddScoutForm({ onAdd, onCancel, initialValue = "" }: AddScoutFormProps) {
  const [newScoutName, setNewScoutName] = useState(initialValue.slice(0, MAX_SCOUT_NAME_LENGTH))

  const handleAdd = async () => {
    if (newScoutName.trim()) {
      await onAdd(newScoutName.trim())
      setNewScoutName("")
    }
  }

  const handleKeyDown = async (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      await handleAdd()
    } else if (e.key === "Escape") {
      onCancel()
    }
  }

  return (
    <div className="p-2 space-y-2">
      <Input
        placeholder="Enter scout name..."
        maxLength={MAX_SCOUT_NAME_LENGTH}
        value={newScoutName}
        onChange={(e) => setNewScoutName(e.target.value)}
        onInput={(e) => setNewScoutName((e.target as HTMLInputElement).value)}
        onKeyDown={handleKeyDown}
        autoFocus
        autoComplete="name"
      />
      <div className="flex gap-1">
        <Button
          size="sm"
          onClick={handleAdd}
          className="flex-1"
        >
          Add
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={onCancel}
          className="flex-1"
        >
          Cancel
        </Button>
      </div>
    </div>
  )
}
