import {
  commitLocalScoutingEntryChanges,
  deletePitScoutingEntry,
  loadPitScoutingByEvent,
  loadScoutingEntriesByEvent,
  savePitScoutingEntry,
  saveScoutingEntries,
} from '@/core/db/database';
import type { DefensePlay, DefenseResult } from '@/core/lib/defense';
import {
  DEMO_EVENT_KEY,
  DEMO_EVENT_KEYS,
  DEMO_SCOUTS,
  isDemoEvent,
  isDemoScout,
} from '@/core/lib/demoEvent';
import { buildMatchKey, type MatchType } from '@/core/lib/matchKeys';
import type { Alliance } from '@/core/lib/matchLineup';
import { clearPickLists, loadPickLists } from '@/core/lib/pickListStorage';
import { adoptSchedule, clearSchedule, loadSchedule } from '@/core/lib/matchScheduleStorage';
import {
  clearCurrentEvent,
  getCurrentEvent,
  removeFromEventHistory,
} from '@/core/lib/tba/eventDataUtils';
import { cacheTBAMatches, clearEventCache, clearEventValidationResults } from '@/core/lib/tbaCache';
import type { TBAMatchData } from '@/core/lib/tbaMatchData';
import { generateRandomGameData } from '@/core/lib/testDataGenerator';
import type { MatchPrediction, Scout } from '@/core/types/gamification';
import type { DrivetrainType, PitScoutingEntryBase } from '@/core/types/pit-scouting';
import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import { gamificationDB } from '@/game-template/gamification';

type Tier = 'elite' | 'strong' | 'average' | 'developing';
type DemoEntry = ScoutingEntryBase<Record<string, unknown>>;

/** How good a made-up team is. Every rate is from 0 to 1. */
export interface TeamSkillProfile {
  teamNumber: number;
  tier: Tier;
  autoAccuracy: number;
  teleopAccuracy: number;
  endgameSuccess: number;
}

/** What one robot did in one match, as `gameData` is saved. */
export type GameDataGenerator = (
  team: TeamSkillProfile,
  match: { eventKey: string; matchKey: string; alliance: Alliance }
) => Record<string, unknown>;

/**
 * What a season can add, so that the demo looks like its game. Without it, the demo makes up
 * matches from the season's own schema.
 */
export interface SeasonDemoData {
  gameData?: GameDataGenerator;
  /** Answers to the season's own pit questions. */
  pitData?: (team: TeamSkillProfile) => Record<string, unknown>;
  /** One alliance's official score breakdown, as The Blue Alliance would send it. */
  scoreBreakdown?: (entries: readonly DemoEntry[]) => Record<string, unknown>;
}

export interface DemoDataOptions extends SeasonDemoData {
  /** The season's own scoring. */
  totalPoints: (entry: DemoEntry) => number;
}

interface DemoMatch {
  matchType: MatchType;
  /** The number a scout enters. For a semifinal this is the set. */
  matchNumber: number;
  red: number[];
  blue: number[];
  /** Playoffs follow a fixed bracket, so that the right alliances meet in the next round. */
  winner?: Alliance;
}

const QUAL_ROUNDS = 12;
const MINUTE = 60_000;
const WEEK = 7 * 24 * 60 * MINUTE;
/** The only teams at the later events. */
const TRAVELING_TEAMS = [1000, 2000];

const between = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)]!;

// ----------------------------------------------------------------------------
// Teams and matches
// ----------------------------------------------------------------------------

const TIERS: { tier: Tier; first: number; count: number; skill: [number, number] }[] = [
  { tier: 'elite', first: 1000, count: 3, skill: [0.85, 1] },
  { tier: 'strong', first: 2000, count: 8, skill: [0.65, 0.85] },
  { tier: 'average', first: 3000, count: 12, skill: [0.4, 0.65] },
  { tier: 'developing', first: 4000, count: 7, skill: [0.15, 0.4] },
];

const createTeams = (): TeamSkillProfile[] =>
  TIERS.flatMap(({ tier, first, count, skill }) =>
    Array.from({ length: count }, (_, index) => ({
      teamNumber: first + index,
      tier,
      autoAccuracy: between(...skill),
      teleopAccuracy: between(...skill),
      endgameSuccess: between(...skill),
    }))
  );

/** The same order on every device, so that several scouts can try the demo schedule together. */
function shuffle<T>(items: readonly T[], seed: number): T[] {
  let state = seed;
  const random = () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
  const result = [...items];
  for (let last = result.length - 1; last > 0; last--) {
    const other = Math.floor(random() * (last + 1));
    [result[last], result[other]] = [result[other]!, result[last]!];
  }
  return result;
}

/** Every team plays once in each round. */
function createQuals(): DemoMatch[] {
  const teams = TIERS.flatMap(({ first, count }) =>
    Array.from({ length: count }, (_, index) => first + index)
  );
  return Array.from({ length: QUAL_ROUNDS }, (_, round) => shuffle(teams, round + 1))
    .flatMap(order =>
      Array.from({ length: order.length / 6 }, (_, match) => order.slice(match * 6, match * 6 + 6))
    )
    .map((six, index) => ({
      matchType: 'qm',
      matchNumber: index + 1,
      red: six.slice(0, 3),
      blue: six.slice(3),
    }));
}

/** An eight-alliance double elimination bracket that the first alliance wins. */
function createPlayoffs(): DemoMatch[] {
  const alliances = [
    [1001, 1000, 2000],
    [1002, 2001, 2002],
    [2003, 2004, 2005],
    [2006, 2007, 3000],
    [3001, 3002, 3003],
    [3004, 3005, 3006],
    [3007, 3008, 3009],
    [3010, 3011, 4000],
  ];
  const semifinals: [red: number, blue: number, winner: Alliance][] = [
    [1, 8, 'red'],
    [4, 5, 'blue'],
    [2, 7, 'red'],
    [3, 6, 'red'],
    [8, 4, 'blue'],
    [7, 6, 'blue'],
    [1, 5, 'red'],
    [2, 3, 'red'],
    [5, 6, 'red'],
    [3, 4, 'red'],
    [1, 2, 'red'],
    [3, 5, 'red'],
    [2, 3, 'red'],
  ];
  const finals: typeof semifinals = [
    [1, 2, 'red'],
    [1, 2, 'red'],
  ];
  const toMatches = (matchType: MatchType, list: typeof semifinals) =>
    list.map(([red, blue, winner], index) => ({
      matchType,
      matchNumber: index + 1,
      red: alliances[red - 1]!,
      blue: alliances[blue - 1]!,
      winner,
    }));
  return [...toMatches('sf', semifinals), ...toMatches('f', finals)];
}

const createMatches = () => [...createQuals(), ...createPlayoffs()];

const keyOf = ({ matchType, matchNumber }: DemoMatch) => buildMatchKey(matchType, matchNumber);

// ----------------------------------------------------------------------------
// What was scouted
// ----------------------------------------------------------------------------

const COMMENTS: Record<Tier, string[]> = {
  elite: ['Incredibly consistent robot', 'Very fast cycles', 'Excellent driver control'],
  strong: ['Solid performance overall', 'Reliable endgame', 'Few mistakes'],
  average: ['Scores, but not every match', 'Okay endgame', 'Room for improvement'],
  developing: ['Still learning the game', 'Had some technical difficulties', 'Good effort'],
};

const PIT_NOTES: Record<Tier, string> = {
  elite: 'Very experienced team with a well-built robot.',
  strong: 'Solid design with good build quality.',
  average: 'Working robot, still sorting out some issues.',
  developing: 'New team, learning as they go.',
};

/** Robots that score less are the ones that defend. Every season's demo gets this. */
function createDefense({ tier }: TeamSkillProfile, opponents: readonly number[]): DefensePlay[] {
  const chance = { elite: 0, strong: 0.05, average: 0.25, developing: 0.3 }[tier];
  if (Math.random() >= chance) return [];
  const results: DefenseResult[] =
    tier === 'developing' ? ['somewhat', 'not', 'not'] : ['very', 'somewhat', 'somewhat', 'not'];
  return Array.from({ length: Math.random() > 0.7 ? 2 : 1 }, () => ({
    team: pick(opponents),
    result: pick(results),
  }));
}

function createEntries(
  matches: readonly DemoMatch[],
  teams: ReadonlyMap<number, TeamSkillProfile>,
  { gameData }: SeasonDemoData
): DemoEntry[] {
  const now = Date.now();
  return DEMO_EVENT_KEYS.flatMap((eventKey, week) =>
    matches.flatMap((match, index) =>
      (['red', 'blue'] as const).flatMap(alliance =>
        match[alliance]
          .filter(teamNumber => week === 0 || TRAVELING_TEAMS.includes(teamNumber))
          .map((teamNumber): DemoEntry => {
            const team = teams.get(teamNumber)!;
            const matchKey = keyOf(match);
            const data = gameData
              ? gameData(team, { eventKey, matchKey, alliance })
              : generateRandomGameData({ auto: team.autoAccuracy, teleop: team.teleopAccuracy });
            const defense = createDefense(team, match[alliance === 'red' ? 'blue' : 'red']);
            return {
              id: `${eventKey}::${matchKey}::${teamNumber}::${alliance}`,
              teamNumber,
              matchNumber: match.matchNumber,
              matchKey,
              allianceColor: alliance,
              scoutName: pick(DEMO_SCOUTS),
              eventKey,
              timestamp: now - week * WEEK - (matches.length - index) * 8 * MINUTE,
              ...(Math.random() > 0.7 && { comments: pick(COMMENTS[team.tier]) }),
              gameData: defense.length
                ? { ...data, teleop: { ...(data.teleop as object), defense } }
                : data,
            };
          })
      )
    )
  );
}

function createPitReport(
  team: TeamSkillProfile,
  index: number,
  { pitData }: SeasonDemoData
): PitScoutingEntryBase {
  const otherDrivetrains: DrivetrainType[] = ['swerve', 'tank', 'mecanum'];
  return {
    id: `pit-${team.teamNumber}-${DEMO_EVENT_KEY}`,
    teamNumber: team.teamNumber,
    eventKey: DEMO_EVENT_KEY,
    scoutName: DEMO_SCOUTS[index % DEMO_SCOUTS.length]!,
    timestamp: Date.now() - WEEK / 7 - index * MINUTE,
    weight: Math.round(between(90, 115)),
    drivetrain: team.tier === 'developing' ? pick(otherDrivetrains) : 'swerve',
    programmingLanguage: Math.random() < 0.9 ? 'Java' : pick(['C++', 'Python', 'LabVIEW'] as const),
    notes: PIT_NOTES[team.tier],
    gameData: pitData?.(team) ?? {},
  };
}

// ----------------------------------------------------------------------------
// Official results and predictions
// ----------------------------------------------------------------------------

/** The matches as The Blue Alliance would send them. Without entries, none was played yet. */
function createOfficialMatches(
  matches: readonly DemoMatch[],
  entries?: readonly DemoEntry[],
  options?: DemoDataOptions
): TBAMatchData[] {
  const now = Math.floor(Date.now() / 1000);
  const played = new Map<string, DemoEntry[]>();
  for (const entry of entries ?? []) {
    if (entry.eventKey !== DEMO_EVENT_KEY) continue;
    const id = `${entry.matchKey} ${entry.allianceColor}`;
    played.set(id, [...(played.get(id) ?? []), entry]);
  }

  return matches.map((match, index) => {
    const scoutedFor = (alliance: Alliance) => played.get(`${keyOf(match)} ${alliance}`) ?? [];
    const score = { red: -1, blue: -1 };
    if (options && entries) {
      for (const alliance of ['red', 'blue'] as const) {
        score[alliance] = scoutedFor(alliance).reduce(
          (sum, entry) => sum + options.totalPoints(entry),
          0
        );
      }
      const { winner } = match;
      const loser = winner === 'red' ? 'blue' : 'red';
      // Fouls decide a playoff match that the bracket says went the other way.
      if (winner && score[winner] <= score[loser]) {
        score[winner] = score[loser] + Math.ceil(between(0, 12));
      }
    }
    const time = entries ? now - (matches.length - index) * 480 : now + (index + 1) * 480;
    const alliance = (side: Alliance) => ({
      score: score[side],
      team_keys: match[side].map(team => `frc${team}`),
      surrogate_team_keys: [],
      dq_team_keys: [],
    });
    const isSemifinal = match.matchType === 'sf';
    return {
      key: `${DEMO_EVENT_KEY}_${keyOf(match)}`,
      event_key: DEMO_EVENT_KEY,
      comp_level: match.matchType,
      set_number: isSemifinal ? match.matchNumber : 1,
      match_number: isSemifinal ? 1 : match.matchNumber,
      alliances: { red: alliance('red'), blue: alliance('blue') },
      winning_alliance:
        score.red === score.blue ? '' : score.red > score.blue ? 'red' : ('blue' as const),
      score_breakdown:
        entries && options?.scoreBreakdown
          ? {
              red: options.scoreBreakdown(scoutedFor('red')),
              blue: options.scoreBreakdown(scoutedFor('blue')),
            }
          : null,
      time,
      predicted_time: time,
      actual_time: entries ? time : 0,
      post_result_time: entries ? time + 180 : 0,
      videos: [],
    };
  });
}

/** Each scout predicts every third match or so. The first one is the best at it. */
function createScoutsAndPredictions(
  matches: readonly DemoMatch[],
  results: readonly TBAMatchData[]
): { scouts: Scout[]; predictions: MatchPrediction[] } {
  const predictions: MatchPrediction[] = [];
  const now = Date.now();
  const scouts = DEMO_SCOUTS.map((name, rank): Scout => {
    const accuracy = 0.85 - rank * 0.05;
    let correct = 0;
    let streak = 0;
    let longestStreak = 0;
    let total = 0;
    matches.forEach((match, index) => {
      const winner = results[index]!.winning_alliance;
      if ((index + rank) % 3 !== 0 || !winner) return;
      const isCorrect = Math.random() < accuracy;
      total++;
      correct += Number(isCorrect);
      streak = isCorrect ? streak + 1 : 0;
      longestStreak = Math.max(longestStreak, streak);
      predictions.push({
        id: `prediction_demo_${rank}_${keyOf(match)}`,
        scoutName: name,
        eventKey: DEMO_EVENT_KEY,
        matchNumber: match.matchNumber,
        matchKey: keyOf(match),
        predictedWinner: isCorrect ? winner : winner === 'red' ? 'blue' : 'red',
        actualWinner: winner,
        isCorrect,
        pointsAwarded: isCorrect ? 10 : 0,
        timestamp: now - (matches.length - index) * 8 * MINUTE,
        verified: true,
      });
    });
    return {
      name,
      stakes: correct * 10,
      stakesFromPredictions: correct * 10,
      totalPredictions: total,
      correctPredictions: correct,
      currentStreak: streak,
      longestStreak,
      detailedCommentsCount: 0,
      createdAt: now - WEEK,
      lastUpdated: now,
    };
  });
  return { scouts, predictions };
}

// ----------------------------------------------------------------------------
// Lists and choices kept on the device
// ----------------------------------------------------------------------------

function changeStoredList(key: string, change: (list: string[]) => string[]): void {
  let stored: unknown;
  try {
    stored = JSON.parse(localStorage.getItem(key) || '[]');
  } catch {
    // A damaged list is started again.
  }
  const list = Array.isArray(stored) ? stored.filter(item => typeof item === 'string') : [];
  localStorage.setItem(key, JSON.stringify([...new Set(change(list))].sort()));
}

function announceChange(): void {
  // The first event empties the list of scouts, and the second reads it again.
  window.dispatchEvent(new Event('scoutDataCleared'));
  window.dispatchEvent(new Event('scoutChanged'));
  window.dispatchEvent(new Event('playerStationChanged'));
  window.dispatchEvent(new Event('dataChanged'));
}

async function publishSchedule(
  matches: readonly DemoMatch[],
  official: TBAMatchData[]
): Promise<void> {
  // There is nowhere to load them from again, so they must not expire.
  await cacheTBAMatches(official, 52 * WEEK);
  adoptSchedule(
    matches
      .filter(({ matchType }) => matchType === 'qm')
      .map(({ matchNumber, red, blue }) => ({
        matchNum: matchNumber,
        redAlliance: red.map(String),
        blueAlliance: blue.map(String),
      })),
    DEMO_EVENT_KEY
  );
  changeStoredList('customEventsList', events => [...events, DEMO_EVENT_KEY]);
}

async function removeDemoRecords(): Promise<void> {
  for (const eventKey of DEMO_EVENT_KEYS) {
    const entries = await loadScoutingEntriesByEvent(eventKey);
    await commitLocalScoutingEntryChanges(
      entries.map(({ id }) => ({ operation: 'delete', documentId: id }))
    );
    for (const { id } of await loadPitScoutingByEvent(eventKey)) await deletePitScoutingEntry(id);
    await clearEventCache(eventKey);
    await clearEventValidationResults(eventKey);
  }
  const { scouts, predictions, scoutAchievements } = gamificationDB;
  await gamificationDB.transaction('rw', [scouts, predictions, scoutAchievements], async () => {
    await predictions
      .filter(({ eventKey, scoutName }) => isDemoEvent(eventKey) || isDemoScout(scoutName))
      .delete();
    await scoutAchievements.filter(({ scoutName }) => isDemoScout(scoutName)).delete();
    await scouts.filter(({ name }) => isDemoScout(name)).delete();
  });
}

// ----------------------------------------------------------------------------
// What the Home page offers
// ----------------------------------------------------------------------------

/** Replaces the schedule on this device and selects the demo event. Keeps everything else. */
export async function loadDemoData(options: DemoDataOptions): Promise<void> {
  await removeDemoRecords();
  const teams = createTeams();
  const matches = createMatches();
  const entries = createEntries(
    matches,
    new Map(teams.map(team => [team.teamNumber, team])),
    options
  );
  await saveScoutingEntries(entries);
  for (const [index, team] of teams.entries()) {
    await savePitScoutingEntry(createPitReport(team, index, options));
  }

  const official = createOfficialMatches(matches, entries, options);
  const { scouts, predictions } = createScoutsAndPredictions(matches, official);
  await gamificationDB.scouts.bulkPut(scouts);
  await gamificationDB.predictions.bulkPut(predictions);

  await publishSchedule(matches, official);
  changeStoredList('eventsList', events => [...events, ...DEMO_EVENT_KEYS]);
  changeStoredList('scoutsList', names => [...names, ...DEMO_SCOUTS]);
  if (!localStorage.getItem('currentScout')) localStorage.setItem('currentScout', DEMO_SCOUTS[0]!);
  if (!localStorage.getItem('playerStation')) localStorage.setItem('playerStation', 'red-1');
  announceChange();
}

/** Only the matches, to practice scouting them. */
export async function loadDemoSchedule(): Promise<void> {
  await removeDemoRecords();
  const matches = createMatches();
  await publishSchedule(matches, createOfficialMatches(matches));
  announceChange();
}

/** Removes the demo events with everything in them, and the demo scouts. Nothing else. */
export async function clearDemoData(): Promise<void> {
  await removeDemoRecords();
  if (DEMO_EVENT_KEYS.some(eventKey => loadSchedule(eventKey).length > 0)) clearSchedule();
  if (isDemoEvent(loadPickLists().record.eventKey)) clearPickLists();

  const withoutDemoEvents = (events: string[]) => events.filter(event => !isDemoEvent(event));
  changeStoredList('eventsList', withoutDemoEvents);
  changeStoredList('customEventsList', withoutDemoEvents);
  changeStoredList('scoutsList', names => names.filter(name => !isDemoScout(name)));
  DEMO_EVENT_KEYS.forEach(removeFromEventHistory);
  if (isDemoEvent(getCurrentEvent())) clearCurrentEvent();
  for (const key of ['eventKey', 'eventName', 'matchStrategyEventFilter']) {
    if (isDemoEvent(localStorage.getItem(key) ?? '')) localStorage.removeItem(key);
  }
  if (isDemoScout(localStorage.getItem('currentScout') ?? '')) {
    localStorage.removeItem('currentScout');
  }
  // Such as pit_assignments_demo.
  for (const key of Object.keys(localStorage)) {
    if (DEMO_EVENT_KEYS.some(eventKey => key.endsWith(`_${eventKey}`)))
      localStorage.removeItem(key);
  }
  announceChange();
}

export async function hasDemoData(): Promise<boolean> {
  if (loadSchedule(DEMO_EVENT_KEY).length > 0) return true;
  for (const eventKey of DEMO_EVENT_KEYS) {
    if ((await loadScoutingEntriesByEvent(eventKey)).length > 0) return true;
  }
  return false;
}
