import { Button } from '@/core/components/ui/button';
import { Card } from '@/core/components/ui/card';
import { useFieldOrientation } from '@/core/hooks/useFieldOrientation';
import { useIsMobile } from '@/core/hooks/use-mobile';
import { isTyping } from '@/core/lib/isTyping';
import { cn } from '@/core/lib/utils';
import { X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ActionLog } from './ActionLog';
import { boundsToScreen, toScreen, type FieldView, type Point } from './coordinates';
import { colorOf } from './drawPath';
import { FieldButton } from './FieldButton';
import { FieldHeader } from './FieldHeader';
import { PathCanvas } from './PathCanvas';
import type {
  FieldMapConfig,
  FieldMapPhase,
  PathWaypoint,
  RecorderMatch,
  StartPoint,
} from './types';
import { useFieldSize } from './useFieldSize';
import { usePathDrawing } from './usePathDrawing';
import { zoneAfter } from './zones';

export interface PathRecorderProps {
  config: FieldMapConfig;
  phase: FieldMapPhase;
  /** 'match': scouting a match. 'reported': an auto a team described. */
  mode?: 'match' | 'reported';
  /** Always Blue for reported autos. */
  alliance: 'red' | 'blue';
  actions: PathWaypoint[];
  onAddAction: (waypoint: PathWaypoint) => void;
  onUndo?: () => void;
  canUndo?: boolean;
  /** Reported autos: the position is already chosen, so skip that step. */
  startPosition?: number;
  match?: RecorderMatch;
  /** The scout's own options, for `config.getOptions`. */
  scoutOptions?: Record<string, unknown>;
  isBrokenDown?: boolean;
  onBrokenDownToggle?: () => void;
  /** How often the robot has defended in this match. */
  defenseCount?: number;
  onDefense?: () => void;
  onNoShow?: () => Promise<unknown>;
  onBack?: () => void;
  onProceed?: () => void;
  proceedLabel?: string;
  /** Replaces the title, such as with a name field. */
  headerSlot?: ReactNode;
  /** Always use the whole screen, over whatever page opened the recorder. */
  fillsScreen?: boolean;
  /** Extra buttons, such as Save and Cancel. */
  actionSlot?: ReactNode;
}

const PROCEEDED_KEY = 'fieldMap.proceededAfter';

/** Records what a robot does by where it happens on the field. */
export function PathRecorder({
  config,
  phase,
  mode = 'match',
  alliance,
  actions,
  onAddAction,
  onUndo,
  canUndo = actions.length > 0,
  startPosition,
  match = {},
  scoutOptions = {},
  isBrokenDown = false,
  onBrokenDownToggle,
  defenseCount = 0,
  onDefense,
  onNoShow,
  onBack,
  onProceed,
  proceedLabel = phase === 'auto' ? 'Teleop' : 'Endgame',
  headerSlot,
  fillsScreen = false,
  actionSlot,
}: PathRecorderProps) {
  const isMatch = mode === 'match';
  const phaseConfig = config.phases[phase];
  const options = config.getOptions?.(scoutOptions, phase) ?? {};
  const isMobile = useIsMobile();
  const { isRotated, toggleRotated } = useFieldOrientation();
  const view: FieldView = { alliance, symmetry: config.symmetry, rotated: isRotated };

  const [placing, setPlacing] = useState<string | null>(null);
  const [pending, setPending] = useState<PathWaypoint | null>(null);
  const [selectedStart, setSelectedStart] = useState<StartPoint | null>(null);
  const [tappedZone, setTappedZone] = useState(phaseConfig.startZone);
  const [fullscreenChoice, setFullscreenChoice] = useState<boolean | null>(null);
  const [isLogOpen, setIsLogOpen] = useState(false);
  const [aspectRatio, setAspectRatio] = useState(2);
  // Small screens need all the room they have.
  const isFullscreen = fillsScreen || (fullscreenChoice ?? (isMatch && isMobile));

  const containerRef = useRef<HTMLDivElement>(null);
  const field = useFieldSize(containerRef, aspectRatio, isFullscreen);

  const start = actions.find(({ type }) => type === 'start');
  const needsStart = phase === 'auto' && !start;
  const zoneKey = phaseConfig.zoneChange === 'tap' ? tappedZone : zoneAfter(config, phase, actions);
  const zone = zoneKey === null ? undefined : config.zones[zoneKey];
  const canDefend = isMatch && onDefense !== undefined;
  const isDefense = (key: string) => config.elements[key]?.input === 'defense';
  const shownElements = ((zoneKey !== null && phaseConfig.elements[zoneKey]) || []).filter(
    key => canDefend || !isDefense(key)
  );
  // A season that leaves it off the field, even in one zone, gets it above the field.
  const isDefenseOnField = Object.values(phaseConfig.elements).every(keys => keys.some(isDefense));
  const isBusy = placing !== null || pending !== null || selectedStart !== null;
  const isBlocked = isBusy || isBrokenDown;
  const placingElement = placing === null ? undefined : config.elements[placing];

  const createWaypoint = (elementKey: string, points: Point[]): PathWaypoint => {
    const { type, actionType, amount } = config.elements[elementKey]!;
    const isLine = points.length > 1;
    return {
      id: crypto.randomUUID(),
      type,
      element: elementKey,
      // Auto shows where an action began. Teleop shows where it ended.
      position: phase === 'auto' ? points[0]! : points.at(-1)!,
      ...(isLine ? { pathPoints: points } : {}),
      timestamp: Date.now(),
      ...(actionType === undefined ? {} : { actionType }),
      ...(amount === undefined ? {} : { amount }),
    };
  };

  const record = (elementKey: string, points: Point[]) => {
    const created = createWaypoint(elementKey, points);
    const waypoint = config.prepare?.(created) ?? created;
    const element = config.elements[elementKey]!;
    const asks = element.details && config.Details && !options.skipDetails?.includes(element.type);
    if (asks) setPending(waypoint);
    else onAddAction(waypoint);
  };

  const pressElement = (elementKey: string) => {
    const element = config.elements[elementKey];
    if (!element || isBlocked || needsStart) return;
    if (element.input === 'defense') onDefense?.();
    else if (element.input === 'place') setPlacing(elementKey);
    else record(elementKey, [{ x: element.x, y: element.y }]);
  };

  const saveStart = ({ x, y, position }: StartPoint) => {
    onAddAction({
      id: crypto.randomUUID(),
      type: 'start',
      position: { x, y },
      startPosition: position,
      timestamp: Date.now(),
    });
    setSelectedStart(null);
  };

  const drawing = usePathDrawing({
    enabled: placing !== null && !isBrokenDown,
    view,
    bounds: zone?.bounds,
    tapOnly: options.tapOnly,
    onDone(points) {
      if (placing === null) return;
      setPlacing(null);
      record(placing, points);
    },
  });

  /** Closes whatever is open. Nothing that was already saved changes. */
  const cancel = () => {
    drawing.cancel();
    setPlacing(null);
    setPending(null);
    setSelectedStart(null);
  };

  // A reported auto starts from the position chosen before opening the recorder.
  const seededStart = useRef(false);
  const presetStart = config.startPoints.find(({ position }) => position === startPosition);
  useEffect(() => {
    if (start) seededStart.current = false;
    else if (needsStart && presetStart && !seededStart.current) {
      seededStart.current = true;
      saveStart(presetStart);
    }
  });

  const secondsLeft = useCountdown(
    isMatch && phaseConfig.durationMs && start ? start.timestamp + phaseConfig.durationMs : null
  );
  const isTimeUp = secondsLeft === 0;
  useEffect(() => {
    if (!options.proceedAfterDuration || !isTimeUp || isBusy || !start || !onProceed) return;
    // Only once, so that coming back to fix something doesn't jump ahead again.
    if (sessionStorage.getItem(PROCEEDED_KEY) === start.id) return;
    sessionStorage.setItem(PROCEEDED_KEY, start.id);
    onProceed();
  });

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isTyping(event.target) || event.repeat) return;
      if (event.ctrlKey || event.metaKey || event.altKey || isLogOpen) return;
      const key = event.key.toLowerCase();
      const onButton = event.target instanceof HTMLElement && event.target.tagName === 'BUTTON';
      const act = (): (() => void) | undefined => {
        if (key === 'escape') return isBusy ? cancel : undefined;
        // The season's form has its own keys.
        if (pending) return undefined;
        if (selectedStart)
          return key === ' ' && !onButton ? () => saveStart(selectedStart) : undefined;
        if (key === 'z') return canUndo && !placing ? onUndo : undefined;
        if (key === 'enter') return onButton || placing ? undefined : onProceed;
        if (isBlocked) return undefined;
        if (needsStart) {
          const point = config.startPoints.find(({ hotkey }) => hotkey?.toLowerCase() === key);
          return point && !presetStart ? () => setSelectedStart(point) : undefined;
        }
        const elementKey = shownElements.find(
          candidate => config.elements[candidate]?.hotkey?.toLowerCase() === key
        );
        return elementKey ? () => pressElement(elementKey) : undefined;
      };
      const action = act();
      if (!action) return;
      event.preventDefault();
      action();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  const totals = Object.entries(config.actions)
    .filter(([, action]) => action.total)
    .map(([type, { label, color }]) => ({
      label,
      color,
      value: actions
        .filter(action => action.type === type)
        .reduce((sum, { amount = 1 }) => sum + amount, 0),
    }));
  const Details = config.Details;

  const content = (
    <div
      className={cn(
        'flex flex-col gap-2',
        isFullscreen ? 'fixed inset-0 z-50 bg-background p-2 text-foreground' : 'relative w-full'
      )}
    >
      <FieldHeader
        title={phase === 'auto' ? 'Autonomous' : 'Teleop'}
        match={match}
        alliance={alliance}
        zone={isMatch && Object.keys(config.zones).length > 1 ? zone : undefined}
        totals={isMatch ? totals : []}
        headerSlot={headerSlot}
        actionSlot={actionSlot}
        isBrokenDown={isBrokenDown}
        onBrokenDownToggle={isMatch ? onBrokenDownToggle : undefined}
        defenseCount={defenseCount}
        onDefense={canDefend && !isDefenseOnField ? onDefense : undefined}
        onNoShow={isMatch && needsStart ? onNoShow : undefined}
        // The start of a reported auto was chosen elsewhere, so it can't be undone here.
        canUndo={canUndo && !(presetStart && actions.length <= 1)}
        onUndo={onUndo}
        isRotated={isRotated}
        onRotate={toggleRotated}
        onOpenLog={isMatch ? () => setIsLogOpen(true) : undefined}
        isFullscreen={isFullscreen}
        onFullscreenToggle={fillsScreen ? undefined : () => setFullscreenChoice(!isFullscreen)}
        onBack={isMatch ? onBack : undefined}
        onProceed={isMatch ? onProceed : undefined}
        proceedLabel={secondsLeft ? `${proceedLabel} (${secondsLeft}s)` : proceedLabel}
        highlightProceed={isTimeUp}
      />

      <div
        ref={containerRef}
        className={cn('w-full', isFullscreen && 'grid min-h-0 flex-1 place-items-center')}
      >
        <div
          data-testid="field-map"
          className={cn(
            'relative overflow-hidden rounded-lg border bg-slate-300 select-none dark:bg-slate-600',
            isTimeUp && 'border-green-500'
          )}
          style={field.width ? field : { width: '100%', aspectRatio }}
        >
          <img
            src={config.image}
            alt=""
            draggable={false}
            onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
              if (naturalWidth && naturalHeight) setAspectRatio(naturalWidth / naturalHeight);
            }}
            className={cn('absolute inset-0 h-full w-full', isRotated && 'rotate-180')}
          />
          <PathCanvas
            config={config}
            view={view}
            width={field.width}
            height={field.height}
            paths={[
              {
                alliance,
                waypoints: pending ? [...actions, pending] : actions,
                connected: phase === 'auto',
              },
            ]}
            drawing={
              placingElement && {
                points: drawing.points,
                color: colorOf(config, placingElement.type),
              }
            }
            area={
              placingElement && zone && Object.keys(config.zones).length > 1
                ? { bounds: zone.bounds, color: colorOf(config, placingElement.type) }
                : undefined
            }
          />
          <div
            data-testid="field-surface"
            className={cn('absolute inset-0 touch-none', placing !== null && 'cursor-crosshair')}
            {...drawing.handlers}
          />

          {!isBusy &&
            !needsStart &&
            phaseConfig.zoneChange === 'tap' &&
            Object.entries(config.zones)
              .filter(([key]) => key !== zoneKey && phaseConfig.elements[key])
              .map(([key, { label, bounds, side }]) => {
                const box = boundsToScreen(bounds, view);
                const color = side && (side === 'own') === (alliance === 'red') ? 'red' : 'blue';
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={isBrokenDown}
                    onClick={() => setTappedZone(key)}
                    className={cn(
                      'absolute grid place-items-center border-2 border-dashed',
                      !side && 'border-amber-500/60 bg-amber-500/15',
                      side && color === 'red' && 'border-red-500/60 bg-red-500/15',
                      side && color === 'blue' && 'border-blue-500/60 bg-blue-500/15'
                    )}
                    style={{
                      left: `${box.xMin * 100}%`,
                      top: `${box.yMin * 100}%`,
                      width: `${(box.xMax - box.xMin) * 100}%`,
                      height: `${(box.yMax - box.yMin) * 100}%`,
                    }}
                  >
                    <span className="rounded bg-slate-900/70 px-2 py-1 text-sm font-bold text-slate-200">
                      {label}
                    </span>
                  </button>
                );
              })}

          {placing === null &&
            pending === null &&
            (needsStart && !presetStart
              ? config.startPoints.map(point => (
                  <FieldButton
                    key={point.position}
                    spot={point}
                    view={view}
                    fieldWidth={field.width}
                    fieldHeight={field.height}
                    disabled={isBlocked}
                    onPress={() => setSelectedStart(point)}
                  />
                ))
              : shownElements.map(key => {
                  const element = config.elements[key];
                  return (
                    element && (
                      <FieldButton
                        key={key}
                        // The page listens for Q, so that it works without a field map too.
                        spot={isDefense(key) ? { ...element, hotkey: 'q' } : element}
                        view={view}
                        fieldWidth={field.width}
                        fieldHeight={field.height}
                        disabled={isBlocked || needsStart}
                        count={
                          isDefense(key)
                            ? defenseCount
                            : element.showCount
                              ? actions.filter(({ type }) => type === element.type).length
                              : undefined
                        }
                        onPress={() => pressElement(key)}
                      />
                    )
                  );
                }))}

          {(isBrokenDown || placingElement || (needsStart && !selectedStart && !presetStart)) && (
            <Card
              className="pointer-events-none absolute top-1 z-10 flex -translate-x-1/2 flex-row items-center gap-2 bg-background/85 px-3 py-1 text-sm"
              // Over the other alliance's half, away from the robot's own buttons.
              style={{ left: `${toScreen({ x: 0.75, y: 0 }, view).x * 100}%` }}
            >
              <span role="status">
                {isBrokenDown
                  ? 'Broken down. Press Resume when it drives.'
                  : placingElement
                    ? `${placingElement.label}: tap${options.tapOnly ? '' : ' or draw'} where it happened`
                    : 'Tap where the robot starts'}
              </span>
              {placingElement && !isBrokenDown && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Cancel"
                  className="pointer-events-auto"
                  onClick={cancel}
                >
                  <X />
                </Button>
              )}
            </Card>
          )}
        </div>
      </div>

      {isFullscreen && (
        <p className="hidden text-center text-sm text-muted-foreground max-sm:portrait:block">
          Turn your phone sideways for a bigger field.
        </p>
      )}

      {selectedStart && (
        <Overlay>
          <Card className="w-72 gap-3 p-4 text-center">
            <h2 className="text-xl font-bold">{selectedStart.label}</h2>
            <Button className="h-12" onClick={() => saveStart(selectedStart)}>
              Confirm start
            </Button>
            <Button variant="ghost" onClick={cancel}>
              Cancel
            </Button>
          </Card>
        </Overlay>
      )}
      {pending && Details && (
        <Overlay>
          <Details
            phase={phase}
            alliance={alliance}
            match={match}
            waypoint={pending}
            onSave={waypoint => {
              setPending(null);
              onAddAction(waypoint);
            }}
            onCancel={cancel}
          />
        </Overlay>
      )}
      <ActionLog config={config} actions={actions} open={isLogOpen} onOpenChange={setIsLogOpen} />
    </div>
  );

  // Outside the page, so the bottom navigation can't cover it. Dialogs still open on top.
  return isFullscreen ? createPortal(content, document.body) : content;
}

function Overlay({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-0 z-20 grid place-items-center overflow-y-auto bg-background/50 p-2">
      {children}
    </div>
  );
}

/** Whole seconds until `endsAt`. Null when there is nothing to wait for. */
function useCountdown(endsAt: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  const isOver = endsAt !== null && now >= endsAt;

  useEffect(() => {
    if (endsAt === null || isOver) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [endsAt, isOver]);

  return endsAt === null ? null : Math.max(0, Math.ceil((endsAt - now) / 1000));
}
