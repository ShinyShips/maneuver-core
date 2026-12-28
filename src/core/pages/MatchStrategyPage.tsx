import { AutoPicker } from '@/core/components/MatchStrategy/AutoPicker';
import { ComparisonBar } from '@/core/components/MatchStrategy/ComparisonBar';
import { FieldWorkspace } from '@/core/components/MatchStrategy/FieldWorkspace';
import { PlaybackControls } from '@/core/components/MatchStrategy/PlaybackControls';
import { ShortcutList } from '@/core/components/MatchStrategy/ShortcutList';
import { StatSourceSwitch } from '@/core/components/MatchStrategy/StatSourceSwitch';
import { StrategyField } from '@/core/components/MatchStrategy/StrategyField';
import { StrategyTools, type ToolLayout } from '@/core/components/MatchStrategy/StrategyTools';
import { TeamsView } from '@/core/components/MatchStrategy/TeamsView';
import { ReportedAutoRecorder } from '@/core/components/ReportedAutoRecorder';
import { Tabs, TabsList, TabsTrigger } from '@/core/components/animate-ui/radix/tabs';
import { Button } from '@/core/components/ui/button';
import { GenericSelector } from '@/core/components/ui/generic-selector';
import { Input } from '@/core/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/core/components/ui/popover';
import { saveReportedAuto } from '@/core/db/database';
import { deletedAuto, type ReportedAuto } from '@/core/field-map/reportedAutos';
import { useFieldOrientation } from '@/core/hooks/useFieldOrientation';
import { useMatchStrategy } from '@/core/hooks/useMatchStrategy';
import { useMediaQuery } from '@/core/hooks/useMediaQuery';
import { useStatSources } from '@/core/hooks/useStatSources';
import { createAutoPlayback } from '@/core/lib/autoPlayback';
import { PEN_SIZES } from '@/core/lib/drawingColors';
import { isTyping } from '@/core/lib/isTyping';
import {
  DEFAULT_LAYOUT,
  PHASE_LABELS,
  pickedAuto,
  poseIn,
  STRATEGY_PHASES,
  type StrategyPhase,
} from '@/core/lib/matchPlan';
import { createStrategyImage, downloadBlob } from '@/core/lib/strategyImage';
import { autoEnds, autoLength, type TeamAuto } from '@/core/lib/teamAutos';
import { readTeamNumbers } from '@/core/lib/strategyStats';
import { cn } from '@/core/lib/utils';
import { STAT_SOURCES, type StatSource } from '@/core/types/match-strategy';
import fieldImage from '@/game-template/assets/field.png';
import { fieldMapConfig } from '@/game-template/field-map-config';
import { matchStrategyConfig } from '@/game-template/match-strategy-config';
import { ChartNoAxesColumn, ChevronDown, ChevronUp, Download, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';

const layout = { ...DEFAULT_LAYOUT, ...matchStrategyConfig.fieldLayout };
type View = 'field' | 'teams';
const BAR_OPEN_KEY = 'matchStrategyBarOpen';

/** Compare the alliances, and work out a plan on the field before a match. */
const MatchStrategyPage = () => {
  const strategy = useMatchStrategy();
  const { plan, scouted, pickedAutos } = strategy;
  const [phase, setPhaseOnly] = useState<StrategyPhase>('autonomous');
  const [playback] = useState(createAutoPlayback);
  /** The auto being drawn, and the slot to pick it for. */
  const [recording, setRecording] = useState<{
    slot: number;
    team: number;
    auto?: TeamAuto;
  } | null>(null);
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
  /** A phone held sideways. */
  const isShort = useMediaQuery('(max-height: 500px) and (min-width: 640px)');
  const isCompact = isNarrow || isShort;
  // There, the comparison bar takes a quarter of the field's height, so it starts out collapsed.
  const [isBarOpen, setIsBarOpen] = useState(() => localStorage.getItem(BAR_OPEN_KEY) === 'true');
  const isCollapsible = isShort && !isFullscreen;
  const toggleBar = () => {
    localStorage.setItem(BAR_OPEN_KEY, String(!isBarOpen));
    setIsBarOpen(!isBarOpen);
  };
  const [openSlot, setOpenSlot] = useState<number | null>(null);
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

  const longestAuto = Math.max(0, ...pickedAutos.map(auto => (auto ? autoLength(auto) : 0)));
  useEffect(() => playback.stop, [playback]);
  const setPhase = (next: StrategyPhase) => {
    playback.stop();
    setPhaseOnly(next);
  };

  const pickAuto = (slot: number, auto: Pick<TeamAuto, 'team' | 'source' | 'id'> | null) => {
    setPhase('autonomous');
    strategy.pickAuto(slot, auto && { team: auto.team, source: auto.source, id: auto.id });
  };

  const saveAuto = async (team: number, eventKey: string, auto: ReportedAuto) => {
    try {
      await saveReportedAuto(
        {
          teamNumber: team,
          eventKey,
          scoutName: localStorage.getItem('currentScout') || 'Match Strategy',
        },
        auto
      );
      return true;
    } catch (error) {
      console.error('Error saving the reported auto:', error);
      toast.error("The auto couldn't be saved. Try again.");
      return false;
    }
  };
  const deleteAuto = async ({ id, name, actions, team, eventKey, timestamp }: TeamAuto) => {
    const auto: ReportedAuto = { id, name, actions, updatedAt: timestamp };
    if (!(await saveAuto(team, eventKey, deletedAuto(auto)))) return;
    toast.success(`${name} deleted`, {
      action: {
        label: 'Undo',
        onClick: () => void saveAuto(team, eventKey, { ...auto, updatedAt: Date.now() }),
      },
    });
  };

  const renderAutos = (
    slot: number,
    { onBack, onClose }: { onBack: () => void; onClose: () => void }
  ) => {
    const team = plan.teams[slot];
    if (!team) return null;
    const auto = pickedAutos[slot];
    const record = (existing?: TeamAuto) => {
      onClose();
      setRecording({ slot, team, auto: existing });
    };
    return (
      <AutoPicker
        slot={slot}
        team={team}
        autos={strategy.autos.filter(known => known.team === team)}
        picked={auto ? pickedAuto(plan, slot) : null}
        robot={poseIn(
          plan.phases,
          'autonomous',
          slot,
          layout,
          auto && autoEnds(auto, slot, fieldMapConfig.symmetry)
        )}
        eventKey={strategy.selectedEvent}
        config={fieldMapConfig}
        onPick={next => {
          const previous = pickedAuto(plan, slot);
          pickAuto(slot, next);
          if (!isCompact) return;
          // The list would cover the field on a phone, so it can't show what was picked.
          onClose();
          toast.success(next ? `Auto set for ${team}` : `No auto for ${team}`, {
            action: { label: 'Undo', onClick: () => strategy.pickAuto(slot, previous ?? null) },
          });
        }}
        onAdd={strategy.selectedEvent ? () => record() : undefined}
        onEdit={record}
        onDelete={known => void deleteAuto(known)}
        onBack={onBack}
      />
    );
  };

  const clearDrawing = () => {
    if (plan.phases[phase].drawing === null) return;
    const goBack = strategy.clearDrawing(phase);
    toast.success(`${PHASE_LABELS[phase]} drawing cleared`, {
      action: { label: 'Undo', onClick: goBack },
    });
  };
  const clearAll = () => {
    playback.stop();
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
        config: fieldMapConfig,
        autos: pickedAutos,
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
      if (recording || event.defaultPrevented || event.altKey || isTyping(event.target)) return;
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
                <span className="sm:hidden short:inline">Auto</span>
                <span className="hidden sm:inline short:hidden">{PHASE_LABELS[id]}</span>
              </>
            ) : (
              PHASE_LABELS[id]
            )}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );

  const tools = (layout: ToolLayout) => (
    <StrategyTools
      layout={layout}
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
      // A phone held sideways has it in the menu under the title.
      onSave={isShort && !isFullscreen ? undefined : () => void saveImage(phase)}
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
      config={fieldMapConfig}
      autos={pickedAutos}
      playback={playback}
      onDraw={drawing => strategy.setDrawing(phase, drawing)}
      onMoveRobot={(slot, pose) => strategy.moveRobot(phase, slot, pose)}
      openSlot={openSlot}
      onStationTap={
        isCollapsible ? slot => setOpenSlot(openSlot === slot ? null : slot) : undefined
      }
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
      autoNames={pickedAutos.map(auto => auto?.name ?? null)}
      isRotated={isRotated}
      isHidden={isCollapsible && !isBarOpen}
      openSlot={openSlot}
      onOpenSlotChange={setOpenSlot}
      renderAutos={renderAutos}
      onTeamChange={strategy.changeTeam}
      onAllianceChange={strategy.applyAlliance}
    />
  );

  const recorder = recording && (
    <ReportedAutoRecorder
      auto={recording.auto}
      defaultName={`Auto ${
        strategy.autos.filter(
          ({ team, source: from }) => team === recording.team && from === 'reported'
        ).length + 1
      }`}
      onCancel={() => setRecording(null)}
      onSave={async auto => {
        const { slot, team, auto: existing } = recording;
        const eventKey = existing?.eventKey || strategy.selectedEvent;
        if (!(await saveAuto(team, eventKey, auto))) return;
        setRecording(null);
        pickAuto(slot, { team, source: 'reported', id: auto.id });
        toast.success(`${auto.name} saved`);
      }}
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
          playback={
            phase === 'autonomous' &&
            longestAuto > 0 && (
              <div className="flex w-44">
                <PlaybackControls playback={playback} length={longestAuto} />
              </div>
            )
          }
          tools={tools}
          field={field}
        />
        {recorder}
      </div>,
      document.body
    );
  }

  const setup = (
    <>
      {strategy.availableEvents.length > 0 && (
        <div className={isCompact ? 'contents' : 'flex min-w-0 items-center gap-2'}>
          <span className="text-sm">Event</span>
          <GenericSelector
            label="Select Event"
            value={strategy.selectedEvent}
            availableOptions={strategy.availableEvents}
            onValueChange={strategy.changeEvent}
            placeholder="Select event"
            className={cn('h-10!', isCompact ? 'w-full' : 'w-32')}
          />
        </div>
      )}
      <div className={isCompact ? 'contents' : 'flex items-center gap-2'}>
        <label htmlFor="match-number" className="text-sm whitespace-nowrap">
          Match #
        </label>
        <Input
          id="match-number"
          inputMode="numeric"
          autoComplete="off"
          placeholder="Optional"
          value={plan.matchNumber}
          onChange={event => strategy.changeMatchNumber(event.target.value)}
          className={cn('h-10', !isCompact && 'w-22')}
        />
      </div>
      {statsMenu && (
        <div className={isCompact ? 'contents' : 'flex items-center gap-2'}>
          <span className="text-sm">Stats</span>
          {statsMenu}
        </div>
      )}
      <span
        role="status"
        className={cn(
          'text-sm whitespace-nowrap text-muted-foreground empty:hidden',
          isCompact && 'col-start-2'
        )}
      >
        {strategy.lookup === 'searching' && (
          <Loader2 aria-label="Looking up the match" className="size-4 animate-spin" />
        )}
        {strategy.lookup === 'missing' && 'No such match'}
      </span>
    </>
  );
  const planButtons = (
    <>
      <Button variant="outline" onClick={clearAll} className="h-10 max-sm:px-3">
        Clear All
      </Button>
      <Button onClick={() => void saveImage()} disabled={isSaving} className="h-10 max-sm:px-3">
        <Download className="max-sm:hidden" /> Save All
      </Button>
    </>
  );
  // A phone needs its height for the field, so what is set once per match folds away.
  const compactTitle = (
    <Popover>
      <h1 className="min-w-0 text-lg! leading-5 font-bold min-[360px]:text-xl! min-[360px]:leading-6">
        <PopoverTrigger className="flex min-h-11 max-w-full flex-col justify-center rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="whitespace-nowrap">Match Strategy</span>
          <span className="flex max-w-full items-center gap-1 text-sm leading-5 font-normal text-muted-foreground">
            <span className="truncate">
              {[strategy.selectedEvent, plan.matchNumber ? `Match ${plan.matchNumber}` : 'Match #']
                .filter(Boolean)
                .join(' · ')}
            </span>
            <ChevronDown aria-hidden className="size-4 shrink-0" />
          </span>
        </PopoverTrigger>
      </h1>
      <PopoverContent
        align="start"
        collisionPadding={8}
        aria-label="Event, match and stats"
        className="grid max-h-(--radix-popover-content-available-height) w-72 grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 overflow-y-auto p-3"
      >
        {setup}
        {isShort && (
          <div className="col-span-2 grid grid-cols-2 gap-2">
            {planButtons}
            <Button
              variant="outline"
              className="col-span-2 h-10"
              disabled={isSaving}
              onClick={() => void saveImage(phase)}
            >
              Save {PHASE_LABELS[phase]} only
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );

  return (
    <div className="flex h-[calc(100dvh-var(--header-height)-var(--bottom-nav-height,0px))] w-full flex-col gap-2 px-4 py-2 max-sm:h-auto max-sm:min-h-[calc(100dvh-var(--header-height))] max-sm:px-2 max-sm:pb-[calc(var(--bottom-nav-height,0px)+0.5rem)] short:h-auto short:min-h-[calc(100dvh-var(--header-height))] short:gap-1.5 short:py-1 short:pb-[calc(var(--bottom-nav-height,0px)+0.25rem)] 2xl:h-[calc(100dvh-var(--header-height)-1rem)]">
      {/* Set rows instead of wrapping, so that nothing ends up alone on a line. */}
      {isCompact && !isShort && (
        <div className="flex shrink-0 items-center justify-between gap-2">
          {compactTitle}
          <div className="flex shrink-0 gap-2">{planButtons}</div>
        </div>
      )}
      {!isCompact && (
        <div className="grid shrink-0 grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 lg:flex">
          <h1 className="text-2xl! font-bold whitespace-nowrap">Match Strategy</h1>
          <div className="flex justify-end gap-2 lg:order-last lg:ml-auto">{planButtons}</div>
          {/* What is being compared: the event, the match and where the numbers come from. */}
          <div className="col-span-2 flex min-w-0 items-center gap-x-4 gap-y-1">{setup}</div>
        </div>
      )}

      <div className="flex shrink-0 items-center gap-1 max-sm:flex-wrap sm:gap-2">
        {isShort && compactTitle}
        {phaseTabs}
        {/* The hint has no room on a phone held upright. Tapping a team offers its autos too. */}
        {phase === 'autonomous' && view === 'field' && (longestAuto > 0 || !isNarrow) && (
          <div className="flex min-w-0 flex-1 max-sm:order-last max-sm:basis-full">
            <PlaybackControls playback={playback} length={longestAuto} />
          </div>
        )}
        <Tabs
          value={view}
          onValueChange={value => setView(value as View)}
          className="ml-auto lg:order-last"
        >
          <TabsList aria-label="View" className="h-11">
            <TabsTrigger value="field" className="px-3 max-[360px]:px-2 sm:px-4 short:px-3">
              Field
            </TabsTrigger>
            <TabsTrigger value="teams" className="px-3 max-[360px]:px-2 sm:px-4 short:px-3">
              Teams
            </TabsTrigger>
          </TabsList>
        </Tabs>
        {isCollapsible && (
          <Button
            variant="outline"
            aria-label="Comparison bar"
            aria-expanded={isBarOpen}
            onClick={toggleBar}
            className="h-11 gap-1 px-2.5"
          >
            <ChartNoAxesColumn />
            {isBarOpen ? <ChevronUp /> : <ChevronDown />}
          </Button>
        )}
        <ShortcutList />
      </div>

      {comparisonBar}

      <div
        className={cn(
          'relative flex min-h-0 flex-1',
          // The smallest phones scroll a little to a field that is worth drawing on.
          view === 'field' && 'max-sm:min-h-104 short:min-h-49'
        )}
      >
        {view === 'field' ? (
          // Out of the flow, so that the field takes its size from the room and not the reverse.
          <div className="absolute inset-0 flex">
            <FieldWorkspace
              aspectRatio={aspectRatio}
              isUpright={isUpright}
              tools={tools}
              field={field}
            />
          </div>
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
      {recorder}
    </div>
  );
};

export default MatchStrategyPage;
