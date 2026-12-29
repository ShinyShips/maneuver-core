import { loadPickLists, pickListKey, savePickLists } from '@/core/lib/pickListStorage';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { useDataCleaning } from './useDataCleaning';

beforeEach(() => localStorage.clear());

it("clears one event's pick lists and leaves the others", async () => {
  for (const event of ['2027one', '2027two']) savePickLists(event, loadPickLists(event));
  const { result } = renderHook(() =>
    useDataCleaning(
      async () => {},
      () => {}
    )
  );
  await act(() => result.current.handleClearEventData('2027ONE'));
  expect(localStorage.getItem(pickListKey('2027one'))).toBeNull();
  expect(localStorage.getItem(pickListKey('2027two'))).not.toBeNull();
});
