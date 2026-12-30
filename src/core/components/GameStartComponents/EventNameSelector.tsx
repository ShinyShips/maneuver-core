import { useState, useEffect } from "react"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/core/components/ui/command"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/core/components/ui/dialog"
import { Button } from "@/core/components/ui/button"
import { Input } from "@/core/components/ui/input"
import { Check, ChevronsUpDown, Plus, Trash2, Calendar, AlertTriangle } from "lucide-react"
import { useEventSwitch } from "@/core/hooks/useEventSwitch"
import { cn } from "@/core/lib/utils"
import { toast } from "sonner"

import { officialEvents } from "@/core/data/eventCatalog"

export function OfficialEventOptions({ selected, onSelect }: {
  selected: string[]
  onSelect(key: string, name: string): void
}) {
  return (
    <CommandGroup heading="Official Events">
      {officialEvents.map(event => {
        const checked = selected.includes(event.key)
        return (
          <CommandItem
            key={event.key}
            value={`${event.name} (${event.key})${event.week !== null ? ` - Week ${event.week}` : ''}`}
            onSelect={() => onSelect(event.key, event.name)}
            className="flex min-h-11 cursor-pointer items-center gap-2"
          >
            <Check className={cn("size-4", !checked && "opacity-0")} />
            <Calendar className="size-4 text-muted-foreground" />
            <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
              {checked && <span className="sr-only">Selected </span>}
              {event.name}
            </span>
            <span className="flex shrink-0 flex-col items-end text-xs text-muted-foreground">
              {event.week !== null && <span>W{event.week}</span>}
              <span className="font-mono">{event.key}</span>
            </span>
          </CommandItem>
        )
      })}
    </CommandGroup>
  )
}

interface EventNameSelectorProps {
  currentEventKey: string
  onEventKeyChange: (eventKey: string) => void
  showCustomEvents?: boolean // Optional prop to hide custom event functionality
  /** Stands out while no event is selected. */
  isRequired?: boolean
  className?: string
  /** For a page that opens the list from somewhere else too. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

export function EventNameSelector({
  currentEventKey,
  onEventKeyChange,
  showCustomEvents = true, // Default to true for backward compatibility
  isRequired = false,
  className,
  open: controlledOpen,
  onOpenChange
}: EventNameSelectorProps) {
  // In development mode, always show custom events for testing
  const isDev = import.meta.env.DEV;
  const allowCustomEvents = showCustomEvents || isDev;
  const [ownOpen, setOwnOpen] = useState(false)
  const open = controlledOpen ?? ownOpen
  const setOpen = onOpenChange ?? setOwnOpen
  const isMissing = isRequired && !currentEventKey
  const [customEvents, setCustomEvents] = useState<string[]>([])
  const [newEventName, setNewEventName] = useState("")
  const [showAddForm, setShowAddForm] = useState(false)
  const { confirmEvent, eventSwitchDialog } = useEventSwitch()

  // Load custom events from localStorage on component mount
  useEffect(() => {
    const savedCustomEvents = localStorage.getItem("customEventsList")
    const currentEvent = localStorage.getItem("eventKey")

    if (savedCustomEvents) {
      try {
        setCustomEvents(JSON.parse(savedCustomEvents))
      } catch {
        setCustomEvents([])
      }
    }

    // If there's a current event set in localStorage but not passed as prop, update the parent
    if (currentEvent && !currentEventKey) {
      onEventKeyChange(currentEvent)
    }
  }, [currentEventKey, onEventKeyChange])

  const saveEvent = async (eventKey: string, eventName?: string) => {
    if (!eventKey.trim()) return

    const trimmedKey = eventKey.trim()
    setOpen(false)
    if (!(await confirmEvent(trimmedKey))) return

    // If it's a custom event (not in official list), add to custom events
    const isOfficial = officialEvents.some(e => e.key === trimmedKey)
    if (!isOfficial && !customEvents.includes(trimmedKey)) {
      const updatedCustom = [...customEvents, trimmedKey].sort()
      setCustomEvents(updatedCustom)
      localStorage.setItem("customEventsList", JSON.stringify(updatedCustom))
    }

    // Always set as current event
    onEventKeyChange(trimmedKey)
    localStorage.setItem("eventKey", trimmedKey)

    setShowAddForm(false)
    setNewEventName("")

    const displayName = eventName || trimmedKey
    toast.success(`Event set to: ${displayName}`)
  }

  /** Only takes it off this list. If it is selected, it stays selected. */
  const removeCustomEvent = (eventKey: string) => {
    const updatedList = customEvents.filter(e => e !== eventKey)
    setCustomEvents(updatedList)
    localStorage.setItem("customEventsList", JSON.stringify(updatedList))

    toast.success(`Removed custom event: ${eventKey}`)
  }

  const handleAddNewEvent = () => {
    if (newEventName.trim()) {
      saveEvent(newEventName)
    }
  }

  return (
    <>
      {eventSwitchDialog}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <button
            className={cn(
              "flex h-9 w-full items-center justify-between gap-2 rounded-md border bg-background px-3 py-2 text-sm shadow-xs hover:bg-accent hover:text-accent-foreground dark:bg-input/30 dark:border-input dark:hover:bg-input/50",
              isMissing && "border-amber-500 text-amber-700 dark:border-amber-500 dark:text-amber-400",
              className
            )}
            role="combobox"
            aria-expanded={open}
          >
            <div className="flex min-w-0 items-center gap-2">
              {isMissing ? <AlertTriangle className="h-4 w-4 shrink-0" /> : <Calendar className="h-4 w-4 shrink-0" />}
              <span className="truncate">{currentEventKey || "Select event..."}</span>
            </div>
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </button>
        </DialogTrigger>
        <DialogContent className="p-0 max-w-75">
          <DialogTitle className="sr-only">Select Event</DialogTitle>
          <DialogDescription className="sr-only">
            Search and select an official 2026 FRC event or add a custom event
          </DialogDescription>
          <Command>
            <CommandInput placeholder="Search events..." />
            <CommandEmpty>
              <div className="text-center p-4">
                <p className="text-sm text-muted-foreground mb-2">No events found</p>
                {allowCustomEvents && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setShowAddForm(true)}
                    className="w-full"
                  >
                    <Plus className="h-4 w-4 mr-2" />
                    Add New Event
                  </Button>
                )}
              </div>
            </CommandEmpty>
            <CommandList>
              {/* Add New Custom Event - At Top */}
              {allowCustomEvents && !showAddForm && (
                <CommandGroup>
                  <CommandItem onSelect={() => setShowAddForm(true)}>
                    <Plus className="mr-2 h-4 w-4" />
                    Add New Custom Event
                  </CommandItem>
                </CommandGroup>
              )}

              {allowCustomEvents && showAddForm && (
                <CommandGroup>
                  <div className="p-2 space-y-2">
                    <Input
                      placeholder="Enter event key (e.g., 2026practice)..."
                      value={newEventName}
                      onChange={(e) => setNewEventName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          handleAddNewEvent()
                        } else if (e.key === "Escape") {
                          setShowAddForm(false)
                          setNewEventName("")
                        }
                      }}
                      autoFocus
                    />
                    <div className="flex gap-1">
                      <Button
                        size="sm"
                        onClick={handleAddNewEvent}
                        className="flex-1"
                      >
                        Add
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setShowAddForm(false)
                          setNewEventName("")
                        }}
                        className="flex-1"
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                </CommandGroup>
              )}

              <OfficialEventOptions selected={[currentEventKey]} onSelect={saveEvent} />

              {/* Custom Events */}
              {allowCustomEvents && customEvents.length > 0 && (
                <CommandGroup heading="Custom Events">
                  {customEvents.map((eventKey) => (
                    <CommandItem
                      key={eventKey}
                      value={eventKey}
                      onSelect={() => saveEvent(eventKey)}
                      className="flex items-center justify-between group"
                    >
                      <div className="flex items-center">
                        <Check
                          className={cn(
                            "mr-2 h-4 w-4",
                            currentEventKey === eventKey ? "opacity-100" : "opacity-0"
                          )}
                        />
                        <div className="flex items-center gap-2">
                          <Calendar className="h-4 w-4 text-muted-foreground" />
                          {eventKey}
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation()
                          removeCustomEvent(eventKey)
                        }}
                        className="h-6 w-6 p-0 opacity-0 group-hover:opacity-100"
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </DialogContent>
      </Dialog>
    </>
  )
}
