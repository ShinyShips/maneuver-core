import { expect, it } from 'vitest';
import { arrangeField } from './fieldLayout';

const field = { aspectRatio: 2.18, isUpright: false, hasPhaseTabs: false };
const fullscreen = { ...field, hasPhaseTabs: true };

it('puts the tools where the field can be largest', () => {
  // A tablet in full screen has height to spare, so the field gets the whole width.
  expect(arrangeField({ ...fullscreen, width: 1008, height: 752 }).tools).toBe('sharedRow');
  // Under the comparison bar, height is what runs out.
  expect(arrangeField({ ...field, width: 1148, height: 440 }).tools).toBe('beside');
  expect(arrangeField({ ...field, width: 788, height: 600 }).tools).toBe('above');
});

it('puts tools on both sides of the field when one column is too short for them', () => {
  // A phone held sideways. In full screen, one row with the phase tabs leaves a larger field.
  expect(arrangeField({ ...field, width: 812, height: 200 }).tools).toBe('bothSides');
  expect(arrangeField({ ...fullscreen, width: 828, height: 374 }).tools).toBe('sharedRow');
  // A laptop window that isn't very tall.
  expect(arrangeField({ ...field, width: 1334, height: 330 }).tools).toBe('bothSides');
  expect(arrangeField({ ...field, width: 1334, height: 450 }).tools).toBe('beside');
  // An upright phone has room for the whole column.
  expect(arrangeField({ ...field, isUpright: true, width: 374, height: 400 }).tools).toBe('beside');
});

it('stacks the tabs and tools when they do not fit in one row', () => {
  expect(arrangeField({ ...fullscreen, width: 600, height: 900 }).tools).toBe('above');
});

it('keeps an upright field as long as it can be', () => {
  expect(arrangeField({ ...field, isUpright: true, width: 374, height: 590 }).tools).toBe('beside');
  expect(arrangeField({ ...field, isUpright: true, width: 374, height: 1200 }).tools).toBe('above');
});

it('shows the stats in full screen only when the field stays as large', () => {
  const hasStats = (width: number, height: number, extra = {}) =>
    arrangeField({ ...fullscreen, ...extra, width, height }).hasStats;
  // Tablets and laptops.
  expect(hasStats(1008, 752)).toBe(true);
  expect(hasStats(1164, 804)).toBe(true);
  expect(hasStats(1350, 752)).toBe(true);
  // The same laptop with the browser's own bars, and a phone held sideways.
  expect(hasStats(1350, 634)).toBe(false);
  expect(hasStats(828, 374)).toBe(false);
  // The two alliances are stacked here, which takes more height.
  expect(hasStats(804, 1164)).toBe(true);
  expect(hasStats(374, 828, { isUpright: true })).toBe(false);
  // The page has its own bar outside full screen.
  expect(hasStats(1008, 752, { hasPhaseTabs: false })).toBe(false);
});

it('shows the stats on every upright tablet, whatever its width', () => {
  const missing = [];
  for (let width = 700; width <= 1100; width += 1) {
    const { hasStats } = arrangeField({ ...fullscreen, width, height: width * 1.3 });
    if (!hasStats) missing.push(width);
  }
  expect(missing).toEqual([]);
});
