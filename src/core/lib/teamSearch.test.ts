import { expect, it } from 'vitest';
import { cleanSearch, readSearch, searchAfter } from './teamSearch';

it('keeps one to three team numbers', () => {
  expect(cleanSearch('40')).toBe('40');
  expect(cleanSearch(' 3006,  4002')).toBe('3006 4002');
  expect(cleanSearch('3006 ')).toBe('3006 ');
  expect(cleanSearch('1 2 3 4')).toBe('1 2 3');
  expect(cleanSearch('1 2 3 ')).toBe('1 2 3');
  expect(cleanSearch('123456 team7')).toBe('12345 7');
  expect(cleanSearch('')).toBe('');
});

it('tells the teams to compare from the number being typed', () => {
  expect(readSearch('')).toEqual({ chosen: [], typed: '' });
  expect(readSearch('40')).toEqual({ chosen: [], typed: '40' });
  expect(readSearch(searchAfter([3006, 4002]))).toEqual({ chosen: [3006, 4002], typed: '' });
  expect(readSearch('3006 3006 40')).toEqual({ chosen: [3006], typed: '40' });
});
