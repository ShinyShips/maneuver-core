import { NoShowButton } from '@/core/components/scoring/NoShowButton';
import { Badge } from '@/core/components/ui/badge';
import { Button } from '@/core/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/core/components/ui/dropdown-menu';
import { cn } from '@/core/lib/utils';
import {
  ArrowRight,
  ChevronLeft,
  List,
  Maximize2,
  Minimize2,
  MoreVertical,
  RotateCw,
  Shield,
  TriangleAlert,
  Undo2,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { FieldZone, RecorderMatch } from './types';

interface FieldHeaderProps {
  title: string;
  match: RecorderMatch;
  alliance: 'red' | 'blue';
  zone?: FieldZone;
  totals: { label: string; value: number; color: string }[];
  headerSlot?: ReactNode;
  actionSlot?: ReactNode;
  isBrokenDown: boolean;
  onBrokenDownToggle?: () => void;
  defenseCount: number;
  onDefense?: () => void;
  onNoShow?: () => Promise<unknown>;
  canUndo: boolean;
  onUndo?: () => void;
  isRotated: boolean;
  onRotate: () => void;
  onOpenLog?: () => void;
  isFullscreen: boolean;
  /** Leave out when the map always fills the screen. */
  onFullscreenToggle?: () => void;
  onBack?: () => void;
  onProceed?: () => void;
  proceedLabel: string;
  highlightProceed: boolean;
}

const MATCH_LABELS = {
  qm: (n: string | number) => `Qual ${n}`,
  sf: (n: string | number) => `Semi ${n}`,
  f: (n: string | number) => `Final ${n}`,
};

/** A double tap must not skip a whole page. */
const PROCEED_DELAY_MS = 1000;
let lastProceed = 0;

export function FieldHeader(props: FieldHeaderProps) {
  const { match, alliance, zone, isFullscreen, isRotated } = props;
  const { matchNumber, matchType = 'qm', teamNumber } = match;
  const zoneColor = zone?.side && (zone.side === 'own') === (alliance === 'red') ? 'red' : 'blue';

  const proceed = () => {
    if (Date.now() - lastProceed < PROCEED_DELAY_MS) return;
    lastProceed = Date.now();
    props.onProceed?.();
  };

  // Icons on a wide screen, and a menu on a narrow one.
  const tools = [
    props.onOpenLog && { label: 'History', icon: List, onSelect: props.onOpenLog },
    {
      label: isRotated ? 'Turn field back' : 'Turn field around',
      icon: RotateCw,
      onSelect: props.onRotate,
    },
    props.onFullscreenToggle && {
      label: isFullscreen ? 'Exit full screen' : 'Full screen',
      icon: isFullscreen ? Minimize2 : Maximize2,
      onSelect: props.onFullscreenToggle,
    },
  ].filter(tool => tool !== undefined);

  return (
    <div className="flex items-center gap-2">
      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden text-xs">
        {isFullscreen && props.onBack && (
          <Button variant="ghost" size="icon" onClick={props.onBack} aria-label="Back">
            <ChevronLeft />
          </Button>
        )}
        {props.headerSlot ?? (
          <span className="hidden text-sm font-bold sm:inline">{props.title}</span>
        )}
        {(matchNumber || teamNumber) && (
          <Badge variant="outline" className="shrink-0">
            {[matchNumber && MATCH_LABELS[matchType](matchNumber), teamNumber]
              .filter(Boolean)
              .join(' · ')}
          </Badge>
        )}
        {zone && (
          <Badge
            className={cn(
              'hidden shrink-0 sm:inline-flex',
              !zone.side && 'bg-amber-600 text-white',
              zone.side &&
                (zoneColor === 'red' ? 'bg-red-600 text-white' : 'bg-blue-600 text-white')
            )}
          >
            {zone.label}
          </Badge>
        )}
        <div className="ml-auto hidden gap-1 md:flex">
          {props.totals.map(({ label, value, color }) => (
            <Badge key={label} variant="outline" style={{ borderColor: color }}>
              {label}: {value}
            </Badge>
          ))}
        </div>
      </div>

      {props.actionSlot}
      {props.onNoShow && <NoShowButton onConfirm={props.onNoShow} />}
      {props.onDefense && (
        <Button
          variant="outline"
          aria-label={props.defenseCount > 0 ? `Defense, ${props.defenseCount} so far` : 'Defense'}
          disabled={props.isBrokenDown}
          onClick={props.onDefense}
        >
          <Shield />
          <span className="hidden sm:inline">Defense</span>
          {props.defenseCount > 0 && props.defenseCount}
        </Button>
      )}
      {props.onBrokenDownToggle && (
        <Button
          variant={props.isBrokenDown ? 'destructive' : 'outline'}
          aria-pressed={props.isBrokenDown}
          aria-label={props.isBrokenDown ? 'Robot is driving again' : 'Broken Down'}
          onClick={props.onBrokenDownToggle}
        >
          <TriangleAlert />
          {props.isBrokenDown ? 'Resume' : <span className="hidden sm:inline">Broken Down</span>}
        </Button>
      )}
      {props.onUndo && (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Undo"
          disabled={!props.canUndo}
          onClick={props.onUndo}
        >
          <Undo2 />
        </Button>
      )}

      <div className="hidden lg:flex">
        {tools.map(({ label, icon: Icon, onSelect }) => (
          <Button
            key={label}
            variant="ghost"
            size="icon"
            title={label}
            aria-label={label}
            onClick={onSelect}
          >
            <Icon />
          </Button>
        ))}
      </div>
      <div className="lg:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="More">
              <MoreVertical />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {tools.map(({ label, icon: Icon, onSelect }) => (
              <DropdownMenuItem key={label} onClick={onSelect}>
                <Icon /> {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {isFullscreen && props.onProceed && (
        <Button
          onClick={proceed}
          aria-label={props.proceedLabel}
          className={cn(
            props.highlightProceed && 'animate-pulse bg-green-600 text-white hover:bg-green-500'
          )}
        >
          <span className="hidden sm:inline">{props.proceedLabel}</span>
          <ArrowRight />
        </Button>
      )}
    </div>
  );
}
