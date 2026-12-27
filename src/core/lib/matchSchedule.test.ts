import { describe, expect, it, vi } from 'vitest';
import { buildMatchKey, parseMatchKey } from './matchKeys';
import { fillLineup, scheduledTeams } from './matchLineup';
import {
  adoptSchedule,
  clearSchedule,
  labelOldSchedule,
  loadSchedule,
  saveSchedule,
} from './matchScheduleStorage';
import { afterSubmit, type RescoutState } from './scoutingFlow';

const match = (matchNum: number, first: number) => ({
  matchNum,
  redAlliance: [first, first + 1, first + 2].map(String),
  blueAlliance: [first + 3, first + 4, first + 5].map(String),
});

describe('match keys', () => {
  it('name the same match both ways, with or without the event', () => {
    expect(['qm', 'sf', 'f'].map(type => buildMatchKey(type as never, 3))).toEqual([
      'qm3',
      'sf3m1',
      'f1m3',
    ]);
    expect(parseMatchKey('2027casj_sf3m1')).toEqual({ matchType: 'sf', matchNumber: 3 });
    expect(parseMatchKey('f1m2')).toEqual({ matchType: 'f', matchNumber: 2 });
    expect(parseMatchKey('qm24')).toEqual({ matchType: 'qm', matchNumber: 24 });
    // Matches the app can't save must not turn into another one.
    expect([parseMatchKey('sf1m2'), parseMatchKey('qf1m1'), parseMatchKey('')]).toEqual([
      null,
      null,
      null,
    ]);
  });
});

describe('the saved schedule', () => {
  it('only counts for its own event', () => {
    saveSchedule([match(1, 1)], '2027txda');
    expect(loadSchedule('2027TXDA ')).toHaveLength(1);
    expect(loadSchedule('2027txho')).toEqual([]);
    expect(loadSchedule('')).toEqual([]);
    // Going back to the first event brings it back, and a new one replaces it.
    expect(loadSchedule('2027txda')).toHaveLength(1);
    saveSchedule([match(1, 7), match(2, 7)], '2027txho');
    expect(loadSchedule('2027txda')).toEqual([]);
    expect(loadSchedule('2027txho')).toHaveLength(2);
    clearSchedule();
    expect(loadSchedule('2027txho')).toEqual([]);
  });

  it('from before this version belongs to the selected event', () => {
    localStorage.setItem('matchData', JSON.stringify([match(1, 1)]));
    localStorage.setItem('eventKey', '2027txda');
    expect(loadSchedule('2027txda')).toEqual([]);
    labelOldSchedule();
    localStorage.setItem('eventKey', '2027txho');
    labelOldSchedule();
    expect(loadSchedule('2027txda')).toHaveLength(1);
    expect(loadSchedule('2027txho')).toEqual([]);
  });

  it('is not shown under the wrong event when saving a new one fails', () => {
    saveSchedule([match(1, 1)], '2027txda');
    const { setItem } = Storage.prototype;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key === 'matchData') throw new DOMException('Full', 'QuotaExceededError');
      setItem.call(this, key, value);
    });
    expect(() => saveSchedule([match(1, 7)], '2027txho')).toThrow();
    expect(loadSchedule('2027txho')).toEqual([]);
    expect(loadSchedule('2027txda')).toEqual([]);
  });

  it('selects its event when it arrives from someone else', () => {
    localStorage.setItem('eventKey', '2027txda');
    expect(adoptSchedule([match(1, 1)], '2027txho').changedEvent).toBe(true);
    expect(localStorage.getItem('eventKey')).toBe('2027txho');
    expect(adoptSchedule([match(1, 1)], '2027txho').changedEvent).toBe(false);
  });
});

describe('the teams of a match', () => {
  const find = (matchType: 'qm' | 'sf', matchNumber: string, eventKey = '2027txda') =>
    scheduledTeams({ eventKey, matchType, matchNumber, alliance: 'red' });

  it('are found by the match number, and never come from another match', () => {
    // Match 2 was removed from the schedule, so the place in the list is not the number.
    saveSchedule([match(1, 1), match(3, 31)], '2027txda');
    expect(find('qm', '3')).toEqual(['31', '32', '33']);
    expect(find('qm', '2')).toEqual([]);
    expect(find('qm', '99')).toEqual([]);
    expect(find('sf', '3')).toEqual([]);
    expect(find('qm', '3', '2027txho')).toEqual([]);
  });

  it('show who a swapped team plays for', () => {
    const slots = fillLineup(['1', '2', '3'], [{ team: '9', scoutName: 'Casey' }], {
      position: 2,
      scoutName: 'Casey',
    });
    expect(slots).toEqual([
      { team: '1', isScouted: false },
      { team: '9', insteadOf: '2', isScouted: true },
      { team: '3', isScouted: false },
    ]);
  });

  it('keep this scout on their own team when someone else reports a swap', () => {
    const own = { position: 1, scoutName: 'Casey' };
    const swap = { team: '9', scoutName: 'Sam' };
    const teams = (scouted: { team: string; scoutName: string }[]) =>
      fillLineup(['1', '2', '3'], scouted, own).map(({ team }) => team);
    expect(teams([swap])).toEqual(['1', '9', '3']);
    // Team 2 was scouted itself, so it did play.
    expect(teams([swap, { team: '2', scoutName: 'Alex' }])).toEqual(['1', '2', '9']);
    expect(
      teams([swap, { team: '2', scoutName: 'Alex' }, { team: '3', scoutName: 'Kim' }])
    ).toEqual(['1', '2', '3']);
  });
});

it('goes through a whole alliance, and then back to Match Validation', () => {
  const rescout: RescoutState = {
    isRescout: true,
    matchNumber: '3',
    matchType: 'sf',
    alliance: 'red',
    eventKey: '2027txda',
    teams: ['1', '2'],
    currentTeamIndex: 0,
  };
  const second = { ...rescout, currentTeamIndex: 1 };
  expect(afterSubmit({ rescout })).toEqual({ to: '/game-start', state: { rescout: second } });
  expect(afterSubmit({ rescout: second })).toEqual({ to: '/match-validation' });
  expect(afterSubmit({ inputs: {} })).toEqual({ to: '/game-start' });
  expect(afterSubmit(null)).toEqual({ to: '/game-start' });
});
