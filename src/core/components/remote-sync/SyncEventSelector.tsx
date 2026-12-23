import { useState, type ReactNode } from 'react';
import { Calendar, Check, ChevronsUpDown, X } from 'lucide-react';
import { eventDisplayName } from '@/core/data/eventCatalog';
import { OfficialEventOptions } from '@/core/components/GameStartComponents/EventNameSelector';
import { Button } from '@/core/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/core/components/ui/command';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/core/components/ui/dialog';
import { Input } from '@/core/components/ui/input';

function customEventKeys(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem('customEventsList') ?? '[]');
    return Array.isArray(saved)
      ? saved.filter(key => typeof key === 'string' && key.length > 0 && !/[\s,]/.test(key))
      : [];
  } catch {
    return [];
  }
}

export function SyncEventSelector({
  id,
  value,
  onChange,
  disabled,
  action,
}: {
  id: string;
  value: string;
  onChange(value: string): void;
  disabled?: boolean;
  action?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>([]);
  const [custom, setCustom] = useState<string[]>([]);
  const selected = [...new Set(value.split(/[\s,]+/).filter(Boolean))];
  const toggle = (key: string) =>
    setDraft(keys => (keys.includes(key) ? keys.filter(item => item !== key) : [...keys, key]));

  return (
    <div className={`grid min-w-0 gap-y-1 ${action ? 'gap-x-3 md:grid-cols-[minmax(0,1fr)_auto]' : ''}`}>
      <Dialog
        open={open}
        onOpenChange={next => {
          if (next) {
            setDraft(selected);
            setCustom(customEventKeys());
          }
          setOpen(next);
        }}
      >
        <DialogTrigger asChild>
          <Button
            type="button"
            id={id}
            variant="outline"
            disabled={disabled}
            className="h-auto min-h-11 w-full justify-between whitespace-normal text-left"
          >
            <Calendar className="shrink-0" />
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              {selected.length ? selected.map(eventDisplayName).join(', ') : 'All events'}
            </span>
            <ChevronsUpDown className="shrink-0 opacity-60" />
          </Button>
        </DialogTrigger>
        <DialogContent className="flex max-h-[90dvh] w-[calc(100%-1.5rem)] flex-col gap-3 overflow-y-auto p-4">
          <DialogTitle className="pr-8">Choose events</DialogTitle>
          <DialogDescription>Search by name or code. Choose as many as you need.</DialogDescription>
          <Command className="h-auto min-h-32 shrink-0">
            <CommandInput placeholder="Search events..." className="text-base" />
            <CommandList className="max-h-[36dvh]">
              <CommandEmpty>Can’t find it? Use Enter event codes below the picker.</CommandEmpty>
              {custom.length > 0 && (
                <CommandGroup heading="Custom Events">
                  {custom.map(key => (
                    <CommandItem
                      key={key}
                      value={key}
                      className="min-h-11 [overflow-wrap:anywhere]"
                      onSelect={() => toggle(key)}
                    >
                      <Check className={draft.includes(key) ? '' : 'opacity-0'} />
                      {key}
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              <OfficialEventOptions selected={draft} onSelect={toggle} />
            </CommandList>
          </Command>
          <div className="flex max-h-28 shrink-0 flex-wrap gap-1 overflow-auto" aria-live="polite">
            {draft.length === 0 ? (
              <span className="text-sm">All events</span>
            ) : (
              draft.map(key => (
                <Button
                  key={key}
                  type="button"
                  variant="secondary"
                  aria-label={`Remove ${eventDisplayName(key)}`}
                  className="h-auto min-h-11 max-w-full whitespace-normal text-left [overflow-wrap:anywhere]"
                  onClick={() => toggle(key)}
                >
                  {eventDisplayName(key)} <X className="size-4 shrink-0" />
                </Button>
              ))
            )}
          </div>
          <div className="flex gap-3">
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-11 px-4 py-3"
              onClick={() => setDraft([])}
            >
              All events
            </Button>
            <Button
              type="button"
              className="h-auto min-h-11 flex-1 px-4 py-3"
              onClick={() => {
                onChange(draft.join(', '));
                setOpen(false);
              }}
            >
              Done
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <details className="md:col-start-1 md:row-start-2">
        <summary className="cursor-pointer py-2 text-sm text-muted-foreground">
          Enter event codes
        </summary>
        <Input
          aria-label="Event codes"
          disabled={disabled}
          value={value}
          placeholder="2026practice, 2026oncmp"
          onChange={event => onChange(event.target.value)}
        />
        <p className="mt-1 text-sm text-muted-foreground">
          Separate codes with commas. Leave blank for all events.
        </p>
      </details>
      {action}
    </div>
  );
}
