import { useIsMobile } from '@/core/hooks/use-mobile';

/** Past this, a dropdown is hard to scan and scroll by touch. */
const MAX_DROPDOWN_OPTIONS = 10;

/** Whether a list of choices should open as a bottom sheet instead of a dropdown. */
export function useOpensAsSheet(optionCount: number): boolean {
  return useIsMobile() && optionCount > MAX_DROPDOWN_OPTIONS;
}
