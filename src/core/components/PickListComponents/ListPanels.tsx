import { Button } from '@/core/components/ui/button';
import { Checkbox } from '@/core/components/ui/checkbox';
import { GenericSelector } from '@/core/components/ui/generic-selector';
import { Input } from '@/core/components/ui/input';
import { findStat } from '@/core/lib/pickListStats';
import { groupOf, toggleFilter } from '@/core/lib/teamFilters';
import { filterOptions, pickListConfig, sortOptions } from '@/game-template/pick-list-config';
import { FileJson, QrCode } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';

const TALL = 'h-12 text-base font-semibold';
const HEADING = 'text-sm text-muted-foreground';

function CheckRow({
  id,
  isOn,
  onToggle,
  children,
}: {
  id: string;
  isOn: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <label htmlFor={id} className="flex min-h-11 items-center gap-3 leading-tight">
      <Checkbox id={id} checked={isOn} onCheckedChange={onToggle} className="size-5" />
      <span>{children}</span>
    </label>
  );
}

export function SortPanel(props: {
  sortBy: string;
  onSort: (key: string) => void;
  filters: string[];
  onFilters: (filters: string[]) => void;
  hidesTaken: boolean;
  onHidesTaken: (hides: boolean) => void;
  eventKey: string;
  eventKeys: string[];
  onEvent: (eventKey: string) => void;
}) {
  const { sortBy, filters, hidesTaken, eventKey, eventKeys } = props;
  const groups = [...new Set(filterOptions.map(groupOf))];
  return (
    <>
      <CheckRow id="hide-taken" isOn={hidesTaken} onToggle={() => props.onHidesTaken(!hidesTaken)}>
        Hide teams that are in an alliance
      </CheckRow>
      {groups.map(group => (
        <div key={group} role="group" aria-label={group}>
          {groups.length > 1 && <h4 className="font-semibold">{group}</h4>}
          {filterOptions
            .filter(filter => groupOf(filter) === group)
            .map(({ id, label, description }) => (
              <CheckRow
                key={id}
                id={`filter-${id}`}
                isOn={filters.includes(id)}
                onToggle={() => props.onFilters(toggleFilter(filters, id))}
              >
                {label}
                {description && (
                  <span className="block text-sm text-muted-foreground">{description}</span>
                )}
              </CheckRow>
            ))}
        </div>
      ))}
      {eventKeys.length > 1 && (
        <div className="grid gap-1.5">
          <label htmlFor="pick-list-event" className={HEADING}>
            Event
          </label>
          <GenericSelector
            id="pick-list-event"
            label="Event"
            className="min-h-11"
            value={eventKey}
            availableOptions={eventKeys}
            onValueChange={props.onEvent}
          />
        </div>
      )}
      <h3 className={HEADING}>Sort by</h3>
      <div role="group" aria-label="Sort by" className="grid grid-cols-2 gap-2">
        {sortOptions.map(({ value, label }) => (
          <Button
            key={value}
            variant={value === sortBy ? 'default' : 'secondary'}
            aria-pressed={value === sortBy}
            className="h-auto min-h-11 justify-start whitespace-normal text-left"
            onClick={() => props.onSort(value)}
          >
            {label}
          </Button>
        ))}
      </div>
    </>
  );
}

const SOMETHING_ELSE = 'Something else';
const labelOf = (role: string | null) =>
  pickListConfig.roles.find(({ key }) => key === role)?.label ?? SOMETHING_ELSE;

/** What choosing this role changes. Null for something else, which changes nothing. */
function explain(role: string | null): string | null {
  const first = pickListConfig.roles.find(({ key }) => key === role)?.first;
  if (first === undefined) return null;
  const shown = first === 'defense' ? 'who a team has defended' : findStat(first)?.label;
  return shown ? `When this is your need, Look up starts with ${shown}.` : null;
}

function RolePicker({
  role,
  onRole,
}: {
  role: string | null;
  onRole: (role: string | null) => void;
}) {
  const explanation = explain(role);
  return (
    <>
      <div role="group" aria-label="What is it for?" className="grid grid-cols-2 gap-2">
        {[...pickListConfig.roles.map(({ key }) => key), null].map(key => (
          <Button
            key={key ?? ''}
            // Otherwise it would submit the form around it.
            type="button"
            variant={key === role ? 'default' : 'secondary'}
            aria-pressed={key === role}
            className={`${TALL} justify-start`}
            onClick={() => onRole(key)}
          >
            {labelOf(key)}
          </Button>
        ))}
      </div>
      {explanation && <p className={HEADING}>{explanation}</p>}
    </>
  );
}

const TAKEN_NAME = 'There’s already a list with that name.';

export function NewListPanel({
  isTaken,
  onCreate,
}: {
  isTaken: (name: string) => boolean;
  onCreate: (name: string, role: string | null) => void;
}) {
  const [role, setRole] = useState<string | null>(null);
  /** Null until it's typed, so that the role can fill it in. */
  const [typed, setTyped] = useState<string | null>(null);
  const name = typed ?? (role === null ? '' : labelOf(role));
  const create = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() && !isTaken(name)) onCreate(name, role);
  };
  return (
    <form className="grid gap-3" onSubmit={create}>
      <h3 className={HEADING}>What is it for?</h3>
      <RolePicker role={role} onRole={setRole} />
      <label htmlFor="new-list-name" className={HEADING}>
        Name
      </label>
      <Input
        id="new-list-name"
        autoComplete="off"
        maxLength={30}
        className="h-12 text-base md:text-base"
        value={name}
        onChange={event => setTyped(event.target.value)}
      />
      {isTaken(name) && (
        <p role="alert" className="text-sm">
          {TAKEN_NAME}
        </p>
      )}
      <Button type="submit" className={TALL} disabled={!name.trim() || isTaken(name)}>
        Create List
      </Button>
    </form>
  );
}

export function ListOptionsPanel(props: {
  name: string;
  role: string | null;
  isMain: boolean;
  isEmpty: boolean;
  isTaken: (name: string) => boolean;
  onRename: (name: string) => void;
  onRole: (role: string | null) => void;
  onNew: () => void;
  /** Trades places with the main list. */
  onSwap: () => void;
  /** Sends every list for the event. */
  onShare: (as: 'qr' | 'file') => void;
  onEmpty: () => void;
  onDelete: () => void;
}) {
  const { isMain } = props;
  const [name, setName] = useState(props.name);
  const canRename = name.trim() !== '' && name.trim() !== props.name && !props.isTaken(name);
  return (
    <>
      {!isMain && (
        <>
          <form
            className="flex gap-2.5"
            onSubmit={event => {
              event.preventDefault();
              if (canRename) props.onRename(name.trim());
            }}
          >
            <Input
              aria-label="Name"
              autoComplete="off"
              maxLength={30}
              className="h-12 text-base md:text-base"
              value={name}
              onChange={event => setName(event.target.value)}
            />
            <Button type="submit" className={`${TALL} px-5`} disabled={!canRename}>
              Rename
            </Button>
          </form>
          {props.isTaken(name) && (
            <p role="alert" className="text-sm">
              {TAKEN_NAME}
            </p>
          )}
          <h3 className={HEADING}>What is it for?</h3>
          <RolePicker role={props.role} onRole={props.onRole} />
        </>
      )}
      {!isMain && (
        <Button variant="secondary" className={TALL} onClick={props.onSwap}>
          Swap with Primary Pick List
        </Button>
      )}
      <Button variant="secondary" className={TALL} onClick={props.onNew}>
        New list
      </Button>
      <h3 className={HEADING}>Send every list, note and Do not pick mark to another device</h3>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" className={TALL} onClick={() => props.onShare('qr')}>
          <QrCode aria-hidden /> Share by QR
        </Button>
        <Button variant="secondary" className={TALL} onClick={() => props.onShare('file')}>
          <FileJson aria-hidden /> Share as file
        </Button>
      </div>
      <Button
        variant="ghost"
        className={`${TALL} text-destructive`}
        disabled={props.isEmpty}
        onClick={props.onEmpty}
      >
        Empty this list
      </Button>
      {!isMain && (
        <Button variant="ghost" className={`${TALL} text-destructive`} onClick={props.onDelete}>
          Delete this list
        </Button>
      )}
    </>
  );
}
