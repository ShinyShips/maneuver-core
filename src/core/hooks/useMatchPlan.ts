import {
  emptyPhases,
  loadMatchPlan,
  saveMatchPlan,
  STRATEGY_PHASES,
  type AutoPick,
  type MatchPlan,
  type PhasePlan,
  type RobotPose,
  type StrategyPhase,
} from '@/core/lib/matchPlan';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

const MAX_UNDO = 50;

/** Holds the match plan, saves it on the device, and undoes changes phase by phase. */
export function useMatchPlan() {
  const [plan, setPlan] = useState(loadMatchPlan);
  const [history, setHistory] = useState<{ phase: StrategyPhase; before: PhasePlan }[]>([]);
  const saveFailed = useRef(false);

  useEffect(() => {
    try {
      saveMatchPlan(plan);
      saveFailed.current = false;
    } catch {
      // Say it once, not with every line that is drawn.
      if (!saveFailed.current)
        toast.error("This device's storage is full, so the plan isn't being saved.");
      saveFailed.current = true;
    }
  }, [plan]);

  const changePhase = (phase: StrategyPhase, change: (current: PhasePlan) => PhasePlan) => {
    setHistory(entries => [...entries, { phase, before: plan.phases[phase] }].slice(-MAX_UNDO));
    setPlan(current => ({
      ...current,
      phases: { ...current.phases, [phase]: change(current.phases[phase]) },
    }));
  };

  /** A picked auto goes when its slot gets another team, so it can't show under the wrong one. */
  const changeTeams = (change: (teams: (number | null)[]) => (number | null)[]) =>
    setPlan(current => {
      const teams = change(current.teams);
      const { autonomous } = current.phases;
      const autos = Object.fromEntries(
        Object.entries(autonomous.autos).filter(
          ([slot, pick]) => pick?.team === teams[Number(slot)]
        )
      );
      return {
        ...current,
        teams,
        phases: { ...current.phases, autonomous: { ...autonomous, autos } },
      };
    });

  /** Puts the drawings and robots back as they were, wherever the plan is now. */
  const restore = (phases: Partial<MatchPlan['phases']>) =>
    setPlan(current => ({ ...current, phases: { ...current.phases, ...phases } }));

  return {
    plan,
    setMatchNumber: (matchNumber: string) => setPlan(current => ({ ...current, matchNumber })),
    setTeams: (teams: (number | null)[]) => changeTeams(() => teams),
    setTeam: (slot: number, team: number | null) =>
      changeTeams(teams => teams.map((existing, index) => (index === slot ? team : existing))),
    /** Moves the robot to where the auto starts. Null for no auto. */
    pickAuto: (slot: number, pick: AutoPick | null) =>
      changePhase('autonomous', current => {
        const autos = { ...current.autos };
        const poses = { ...current.poses };
        delete autos[slot];
        delete poses[slot];
        return { ...current, poses, autos: pick ? { ...autos, [slot]: pick } : autos };
      }),
    /** Call when a pen or eraser line is finished. */
    setDrawing: (phase: StrategyPhase, drawing: string) =>
      changePhase(phase, current => ({ ...current, drawing })),
    moveRobot: (phase: StrategyPhase, slot: number, pose: RobotPose) =>
      changePhase(phase, current => ({ ...current, poses: { ...current.poses, [slot]: pose } })),
    canUndo: (phase: StrategyPhase) => history.some(entry => entry.phase === phase),
    undo(phase: StrategyPhase) {
      const index = history.map(entry => entry.phase).lastIndexOf(phase);
      if (index < 0) return;
      restore({ [phase]: history[index]!.before });
      setHistory(history.filter((_, position) => position !== index));
    },
    /** Clears one phase's drawing and leaves its robots. Returns a way back. */
    clearDrawing(phase: StrategyPhase): () => void {
      const { drawing } = plan.phases[phase];
      changePhase(phase, current => ({ ...current, drawing: null }));
      // Only the drawing. A robot may have moved since.
      return () =>
        setPlan(current => ({
          ...current,
          phases: { ...current.phases, [phase]: { ...current.phases[phase], drawing } },
        }));
    },
    /** Clears every phase's drawing, robots and autos. The teams and match stay. Returns a way back. */
    clearAll(): () => void {
      const before = plan.phases;
      setHistory(entries =>
        [...entries, ...STRATEGY_PHASES.map(phase => ({ phase, before: before[phase] }))].slice(
          -MAX_UNDO
        )
      );
      restore(emptyPhases());
      return () => restore(before);
    },
  };
}
