import { Popover, PopoverContent, PopoverTrigger } from '@/core/components/ui/popover';
import { PEN_SIZES, PRESET_COLORS } from '@/core/lib/drawingColors';
import { cn } from '@/core/lib/utils';
import {
  Check,
  Eraser,
  Maximize2,
  Minimize2,
  Pencil,
  RotateCw,
  Save,
  Trash2,
  Undo2,
} from 'lucide-react';
import { forwardRef, useState, type ComponentPropsWithoutRef, type ReactNode } from 'react';

/**
 * All tools in a row above the field or a column beside it, or half of them on each side: what you
 * draw with on the left, and the rest on the right.
 */
export type ToolLayout = 'row' | 'column' | 'left' | 'right';

interface StrategyToolsProps {
  layout: ToolLayout;
  isErasing: boolean;
  onErasingChange: (isErasing: boolean) => void;
  penWidth: number;
  onPenWidthChange: (width: number) => void;
  color: string;
  onColorChange: (color: string) => void;
  canUndo: boolean;
  onUndo: () => void;
  canClear: boolean;
  onClear: () => void;
  /** Leave out if there is no room for it here. */
  onSave?: () => void;
  onRotate: () => void;
  isFullscreen: boolean;
  onFullscreenToggle: () => void;
}

export function StrategyTools(props: StrategyToolsProps) {
  const [open, setOpen] = useState<'size' | 'color' | null>(null);
  const { layout } = props;
  const isHalf = layout === 'left' || layout === 'right';
  const size = PEN_SIZES.find(({ width }) => width === props.penWidth) ?? PEN_SIZES[1]!;

  return (
    <div
      role="toolbar"
      data-column={layout === 'column' ? '' : undefined}
      aria-label={layout === 'right' ? 'More tools' : 'Drawing tools'}
      className={cn(
        'group @container flex gap-0.5 overflow-auto rounded-xl border bg-card p-1 sm:gap-1',
        layout === 'row' ? 'w-full' : 'max-h-full flex-col',
        layout === 'column' && 'w-20',
        isHalf && 'w-13'
      )}
    >
      {layout !== 'right' && (
        <>
          <Tool
            label="Draw"
            aria-pressed={!props.isErasing}
            isOn={!props.isErasing}
            onClick={() => props.onErasingChange(false)}
          >
            <Pencil />
          </Tool>
          <Tool
            label="Erase"
            aria-pressed={props.isErasing}
            isOn={props.isErasing}
            onClick={() => props.onErasingChange(true)}
          >
            <Eraser />
          </Tool>
        </>
      )}
      {layout !== 'left' && (
        <>
          <Tool label="Undo" disabled={!props.canUndo} onClick={props.onUndo}>
            <Undo2 />
          </Tool>
          <Tool label="Clear" disabled={!props.canClear} onClick={props.onClear}>
            <Trash2 />
          </Tool>
        </>
      )}
      {layout !== 'right' && (
        <>
          <Popover open={open === 'size'} onOpenChange={isOpen => setOpen(isOpen ? 'size' : null)}>
            <PopoverTrigger asChild>
              <Tool label={size.label} aria-label={`Pen size: ${size.label}`}>
                <span className="text-sm leading-5 font-bold">{size.short}</span>
              </Tool>
            </PopoverTrigger>
            <PopoverContent className="flex w-auto gap-1 p-2">
              {PEN_SIZES.map(({ label, width }) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={width === props.penWidth}
                  className="grid h-16 w-16 place-items-center rounded-md border text-xs hover:bg-accent aria-pressed:bg-accent"
                  onClick={() => {
                    props.onPenWidthChange(width);
                    setOpen(null);
                  }}
                >
                  <span
                    className="w-9 rounded-full bg-foreground"
                    style={{ height: width * 1000 }}
                  />
                  {label}
                </button>
              ))}
            </PopoverContent>
          </Popover>
          <Popover
            open={open === 'color'}
            onOpenChange={isOpen => setOpen(isOpen ? 'color' : null)}
          >
            <PopoverTrigger asChild>
              <Tool label="Color" aria-label="Pen color">
                <span className="size-5 rounded border" style={{ backgroundColor: props.color }} />
              </Tool>
            </PopoverTrigger>
            <PopoverContent className="grid w-auto grid-cols-5 gap-1 p-2">
              {PRESET_COLORS.map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  title={label}
                  aria-label={label}
                  aria-pressed={value === props.color}
                  className="grid size-11 place-items-center rounded-md border"
                  style={{ backgroundColor: value }}
                  onClick={() => {
                    props.onColorChange(value);
                    // Picking a color means the next thing is to draw with it.
                    props.onErasingChange(false);
                    setOpen(null);
                  }}
                >
                  {value === props.color && <Check className="text-white mix-blend-difference" />}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        </>
      )}
      {layout !== 'left' && (
        <>
          {props.onSave && (
            <Tool label="Save" aria-label="Save this phase as an image" onClick={props.onSave}>
              <Save />
            </Tool>
          )}
          <Tool label="Rotate" aria-label="Turn field around" onClick={props.onRotate}>
            <RotateCw />
          </Tool>
          <Tool
            label={props.isFullscreen ? 'Exit' : 'Full screen'}
            aria-label={props.isFullscreen ? 'Exit full screen' : 'Full screen'}
            onClick={props.onFullscreenToggle}
          >
            {props.isFullscreen ? <Minimize2 /> : <Maximize2 />}
          </Tool>
        </>
      )}
    </div>
  );
}

interface ToolProps extends ComponentPropsWithoutRef<'button'> {
  label: string;
  isOn?: boolean;
  children: ReactNode;
}

const Tool = forwardRef<HTMLButtonElement, ToolProps>(
  ({ label, isOn, children, ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      {...props}
      className={cn(
        'flex min-h-10 min-w-9 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-1 text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-5 [&_svg]:shrink-0',
        isOn && 'bg-primary text-primary-foreground hover:bg-primary/90'
      )}
    >
      {children}
      {/* In a row that is too narrow for words, the icons are enough. */}
      <span aria-hidden className="hidden whitespace-nowrap @xl:block md:group-data-column:block">
        {label}
      </span>
    </button>
  )
);
Tool.displayName = 'Tool';
