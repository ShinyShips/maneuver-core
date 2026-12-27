import { ComparisonBar } from '@/core/components/MatchStrategy/ComparisonBar';
import { FieldWorkspace } from '@/core/components/MatchStrategy/FieldWorkspace';
import { ShortcutList } from '@/core/components/MatchStrategy/ShortcutList';
import { StatSourceSwitch } from '@/core/components/MatchStrategy/StatSourceSwitch';
import { StrategyField } from '@/core/components/MatchStrategy/StrategyField';
import { StrategyTools } from '@/core/components/MatchStrategy/StrategyTools';
import { TeamsView } from '@/core/components/MatchStrategy/TeamsView';
import { Tabs, TabsList, TabsTrigger } from '@/core/components/animate-ui/radix/tabs';
import { Button } from '@/core/components/ui/button';
import { GenericSelector } from '@/core/components/ui/generic-selector';
import { Input } from '@/core/components/ui/input';
import { useFieldOrientation } from '@/core/hooks/useFieldOrientation';
import { useMatchStrategy } from '@/core/hooks/useMatchStrategy';
import { useMediaQuery } from '@/core/hooks/useMediaQuery';
import { useStatSources } from '@/core/hooks/useStatSources';
import { PEN_SIZES } from '@/core/lib/drawingColors';
import { isTyping } from '@/core/lib/isTyping';
import {
  DEFAULT_LAYOUT,
  PHASE_LABELS,
  STRATEGY_PHASES,
  type StrategyPhase,
} from '@/core/lib/matchPlan';
import { createStrategyImage, downloadBlob } from '@/core/lib/strategyImage';
import { readTeamNumbers } from '@/core/lib/strategyStats';
import { cn } from '@/core/lib/utils';
import { STAT_SOURCES, type StatSource } from '@/core/types/match-strategy';
import fieldImage from '@/game-template/assets/field.png';
import { matchStrategyConfig } from '@/game-template/match-strategy-config';
import { Download, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';

const layout = { ...DEFAULT_LAYOUT, ...matchStrategyConfig.fieldLayout };
type View = 'field' | 'teams';

/** Compare the alliances, and work out a plan on the field before a match. */
const MatchStrategyPage = () => {
  const strategy = useMatchStrategy();
  const { plan, scouted } = strategy;
  const [phase, setPhase] = useState<StrategyPhase>('autonomous');
  const [view, setView] = useState<View>('field');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isErasing, setIsErasing] = useState(false);
  const [penWidth, setPenWidth] = useState(PEN_SIZES[1]!.width);
  const [color, setColor] = useState('#ef4444');
  const [isSaving, setIsSaving] = useState(false);
  // Close enough until the field image has loaded.
  const [aspectRatio, setAspectRatio] = useState(2);
  const { isRotated, toggleRotated } = useFieldOrientation();
  const isUpright = useMediaQuery('(orientation: portrait) and (max-width: 699px)');
  const isNarrow = useMediaQuery('(max-width: 639px)');
  const isFieldShown = isFullscreen || view === 'field';

  const planTeams = plan.teams.filter(team => team !== null);
  const { source, outside, isAvailable, chooseSource } = useStatSources(
    strategy.selectedEvent,
    planTeams.length ? planTeams : strategy.availableTeams
  );
  const numbers = plan.teams.map((team, slot) => {
    const stats = scouted[slot];
    const data =
      source === 'scouted' ? stats?.matchCount && stats : team && outside[source]?.teams[team];
    return readTeamNumbers(matchStrategyConfig, source, data);
  });
  const shownSources = (Object.keys(STAT_SOURCES) as StatSource[]).filter(
    id => matchStrategyConfig.sources[id]
  );

  const clearDrawing = () => {
    if (plan.phases[phase].drawing === null) return;
    const goBack = strategy.clearDrawing(phase);
    toast.success(`${PHASE_LABELS[phase]} drawing cleared`, {
      action: { label: 'Undo', onClick: goBack },
    });
  };
  const clearAll = () => {
    const goBack = strategy.clearAll();
    toast.success('Every phase cleared', { action: { label: 'Undo', onClick: goBack } });
  };

  const saveImage = async (only?: StrategyPhase) => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      const image = await createStrategyImage({
        plan,
        phases: only ? [only] : STRATEGY_PHASES,
        fieldImage,
        layout,
      });
      const match = plan.matchNumber.trim().replace(/[^\w-]+/g, '-');
      const date = new Date().toLocaleDateString('en-CA');
      downloadBlob(
        image,
        [match && `match-${match}`, 'strategy', only, date].filter(Boolean).join('-') + '.png'
      );
      toast.success(
        only ? `${PHASE_LABELS[only]} image downloaded` : 'Image downloaded with all 3 phases'
      );
    } catch (error) {
      console.error('Error saving the strategy image:', error);
      toast.error("The image couldn't be saved. Your plan is still here.");
    } finally {
      setIsSaving(false);
    }
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // A robot, a menu or a text box may have used the key already.
      if (event.defaultPrevented || event.altKey || isTyping(event.target)) return;
      if (event.target instanceof Element && event.target.closest('[role=dialog], [role=menu]'))
        return;
      const key = event.key.toLowerCase();
      const act = (): (() => void) | undefined => {
        if (event.ctrlKey || event.metaKey) {
          if (key === 's') return () => void saveImage();
          if (key === 'z' && !event.shiftKey && isFieldShown) return () => strategy.undo(phase);
          return undefined;
        }
        if (['1', '2', '3'].includes(key)) return () => setPhase(STRATEGY_PHASES[Number(key) - 1]!);
        if (!isFieldShown) return undefined;
        if (isFullscreen && (key === 'arrowleft' || key === 'arrowright')) {
          const step = key === 'arrowleft' ? 2 : 1;
          const index = STRATEGY_PHASES.indexOf(phase);
          return () => setPhase(STRATEGY_PHASES[(index + step) % 3]!);
        }
        if (key === 'escape') return isFullscreen ? () => setIsFullscreen(false) : undefined;
        return {
          d: () => setIsErasing(false),
          e: () => setIsErasing(true),
          r: toggleRotated,
          f: () => setIsFullscreen(!isFullscreen),
        }[key];
      };
      const action = act();
      if (!action) return;
      event.preventDefault();
      if (!event.repeat) action();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  const phaseTabs = (
    <Tabs value={phase} onValueChange={value => setPhase(value as StrategyPhase)}>
      <TabsList aria-label="Phase" className="h-11">
        {STRATEGY_PHASES.map(id => (
          <TabsTrigger key={id} value={id} className="px-2 sm:px-3">
            {id === 'autonomous' ? (
              <>
                <span className="sm:hidden">Auto</span>
                <span className="hidden sm:inline">{PHASE_LABELS[id]}</span>
              </>
            ) : (
              PHASE_LABELS[id]
            )}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );

  const tools = (isRow: boolean) => (
    <StrategyTools
      isRow={isRow}
      isErasing={isErasing}
      onErasingChange={setIsErasing}
      penWidth={penWidth}
      onPenWidthChange={setPenWidth}
      color={color}
      onColorChange={setColor}
      canUndo={strategy.canUndo(phase)}
      onUndo={() => strategy.undo(phase)}
      canClear={plan.phases[phase].drawing !== null}
      onClear={clearDrawing}
      onSave={() => void saveImage(phase)}
      onRotate={toggleRotated}
      isFullscreen={isFullscreen}
      onFullscreenToggle={() => setIsFullscreen(!isFullscreen)}
    />
  );
  const field = (
    <StrategyField
      fieldImage={fieldImage}
      aspectRatio={aspectRatio}
      onAspectRatio={setAspectRatio}
      layout={layout}
      plan={plan}
      phase={phase}
      // A wider eraser, so that a line goes in one pass.
      pen={{ color, width: isErasing ? penWidth * 4 : penWidth, erase: isErasing }}
      isRotated={isRotated}
      isUpright={isUpright}
      onDraw={drawing => strategy.setDrawing(phase, drawing)}
      onMoveRobot={(slot, pose) => strategy.moveRobot(phase, slot, pose)}
    />
  );

  const statsMenu = shownSources.length > 1 && (
    <StatSourceSwitch
      sources={shownSources}
      source={source}
      outside={outside}
      isAvailable={isAvailable}
      onChange={chooseSource}
    />
  );
  const comparisonBar = (
    <ComparisonBar
      teams={plan.teams}
      numbers={numbers}
      matchCounts={source === 'scouted' ? scouted.map(stats => stats?.matchCount ?? 0) : undefined}
      phase={phase}
      availableTeams={strategy.availableTeams}
      alliances={strategy.alliances}
      onTeamChange={strategy.changeTeam}
      onAllianceChange={strategy.applyAlliance}
    />
  );

  if (isFullscreen) {
    // Outside the page, so the bottom navigation can't cover it. Menus still open on top.
    return createPortal(
      <div
        className="fixed inset-0 z-50 flex flex-col gap-2 bg-background p-2 text-foreground"
        style={{
          paddingTop: 'max(0.5rem, env(safe-area-inset-top))',
          paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))',
        }}
      >
        <FieldWorkspace
          aspectRatio={aspectRatio}
          isUpright={isUpright}
          phaseTabs={phaseTabs}
          stats={{ menu: statsMenu, bar: comparisonBar }}
          tools={tools}
          field={field}
        />
      </div>,
      document.body
    );
  }

  return (
    <div className="flex h-[calc(100dvh-var(--header-height)-var(--bottom-nav-height,0px))] w-full flex-col gap-2 px-4 py-2 max-sm:h-auto max-sm:px-2 max-sm:pb-[calc(var(--bottom-nav-height,0px)+0.5rem)] short:h-auto short:pb-[calc(var(--bottom-nav-height,0px)+0.5rem)] 2xl:h-[calc(100dvh-var(--header-height)-1rem)]">
      {/* Set rows instead of wrapping, so that nothing ends up alone on a line. */}
      <div className="grid shrink-0 grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 lg:flex">
        <h1 className="text-xl! font-bold whitespace-nowrap sm:text-2xl!">Match Strategy</h1>
        <div className="flex justify-end gap-2 lg:order-last lg:ml-auto">
          <Button variant="outline" onClick={clearAll} className="h-10 max-sm:px-3">
            Clear All
          </Button>
          <Button onClick={() => void saveImage()} disabled={isSaving} className="h-10 max-sm:px-3">
            <Download className="max-sm:hidden" /> Save All
          </Button>
        </div>
        {/* What is being compared: the event, the match and where the numbers come from. */}
        <div className="col-span-2 flex min-w-0 items-center gap-x-4 gap-y-1 max-sm:flex-wrap max-sm:gap-x-2">
          {strategy.availableEvents.length > 0 && (
            <div className="flex min-w-0 items-center gap-2 max-sm:flex-1">
              <span className="text-sm max-sm:sr-only">Event</span>
              <GenericSelector
                label="Select Event"
                value={strategy.selectedEvent}
                availableOptions={strategy.availableEvents}
                onValueChange={strategy.setSelectedEvent}
                placeholder="Select event"
                className="h-10! w-32 max-sm:w-full"
              />
            </div>
          )}
          <div className="flex items-center gap-2">
            <label htmlFor="match-number" className="text-sm whitespace-nowrap max-sm:sr-only">
              Match #
            </label>
            <Input
              id="match-number"
              inputMode="numeric"
              autoComplete="off"
              placeholder={isNarrow ? 'Match #' : 'Optional'}
              value={plan.matchNumber}
              onChange={event => strategy.changeMatchNumber(event.target.value)}
              className="h-10 w-22"
            />
          </div>
          {statsMenu && (
            <div className="flex items-center gap-2">
              <span className="text-sm max-sm:sr-only">Stats</span>
              {statsMenu}
            </div>
          )}
          <span
            role="status"
            className="text-sm whitespace-nowrap text-muted-foreground empty:hidden max-sm:basis-full"
          >
            {strategy.lookup === 'searching' && (
              <Loader2 aria-label="Looking up the match" className="size-4 animate-spin" />
            )}
            {strategy.lookup === 'missing' && 'No such match'}
          </span>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        {phaseTabs}
        <Tabs
          value={view}
          onValueChange={value => setView(value as View)}
          className="ml-auto lg:order-last"
        >
          <TabsList aria-label="View" className="h-11">
            <TabsTrigger value="field" className="px-3 sm:px-4">
              Field
            </TabsTrigger>
            <TabsTrigger value="teams" className="px-3 sm:px-4">
              Teams
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <ShortcutList />
      </div>

      {comparisonBar}

      <div
        className={cn(
          'relative flex min-h-0 flex-1',
          // Small screens scroll to a field that is worth drawing on.
          view === 'field' && 'max-sm:h-[70dvh] max-sm:flex-none short:h-[80dvh] short:flex-none'
        )}
      >
        {view === 'field' ? (
          <FieldWorkspace
            aspectRatio={aspectRatio}
            isUpright={isUpright}
            tools={tools}
            field={field}
          />
        ) : (
          <TeamsView
            config={matchStrategyConfig}
            teams={plan.teams}
            numbers={numbers}
            scouted={scouted}
          />
        )}
        {plan.teams.every(team => team === null) && (
          <p className="pointer-events-none absolute top-1/2 left-1/2 w-max max-w-[80%] -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background/90 px-4 py-2 text-center">
            Enter a match number, or tap a slot to pick a team.
          </p>
        )}
      </div>
    </div>
  );
};

export default MatchStrategyPage;
