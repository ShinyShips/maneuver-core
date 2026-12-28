import { cn } from '@/core/lib/utils';
import type { ComponentType } from 'react';
import { toScreen, type FieldView } from './coordinates';

interface FieldButtonProps {
  spot: {
    x: number;
    y: number;
    width?: number;
    height?: number;
    label: string;
    icon?: ComponentType<{ className?: string }>;
    iconClassName?: string;
    hotkey?: string;
  };
  view: FieldView;
  /** Of the field on screen, in pixels. */
  fieldWidth: number;
  fieldHeight: number;
  disabled?: boolean;
  count?: number;
  onPress: () => void;
}

const DEFAULT_WIDTH = 0.06;
const MIN_SIZE = 36;

/** A button placed on the field where the thing it stands for is. */
export function FieldButton({
  spot,
  view,
  fieldWidth,
  fieldHeight,
  disabled = false,
  count,
  onPress,
}: FieldButtonProps) {
  const { x, y } = toScreen(spot, view);
  const width = Math.max(MIN_SIZE, (spot.width ?? DEFAULT_WIDTH) * fieldWidth);
  const height = Math.max(
    MIN_SIZE,
    spot.height === undefined ? DEFAULT_WIDTH * fieldWidth : spot.height * fieldHeight
  );
  const size = Math.min(width, height, 80);
  const Icon = spot.icon;

  return (
    <button
      type="button"
      disabled={disabled}
      // Saves the moment it's touched. Waiting for the finger to lift loses quick presses.
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        onPress();
      }}
      // Keyboards and screen readers click without a pointer.
      onClick={event => {
        if (event.detail === 0) onPress();
      }}
      className={cn(
        'absolute -translate-x-1/2 -translate-y-1/2 rounded-xl border shadow-lg select-none',
        'flex flex-col items-center justify-center gap-0.5 touch-manipulation',
        'bg-slate-800/85 border-slate-500 text-slate-200 hover:border-white hover:bg-slate-700',
        'disabled:opacity-30 disabled:pointer-events-none'
      )}
      style={{ left: `${x * 100}%`, top: `${y * 100}%`, width, height }}
    >
      {Icon && (
        <span
          className="grid place-items-center"
          style={{ width: size * 0.45, height: size * 0.45 }}
        >
          <Icon className={cn('h-full w-full', spot.iconClassName)} />
        </span>
      )}
      <span
        className="font-medium leading-none whitespace-nowrap"
        style={{ fontSize: Math.max(8, size * 0.2) }}
      >
        {spot.label}
        {spot.hotkey && <span className="hidden lg:inline"> ({spot.hotkey.toUpperCase()})</span>}
      </span>
      {!!count && (
        <span className="absolute -top-2 -right-2 min-w-5 rounded-full bg-blue-500 px-1 text-xs font-bold text-white">
          {count}
        </span>
      )}
    </button>
  );
}
