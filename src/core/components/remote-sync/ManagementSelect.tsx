import { GenericSelector } from '@/core/components/ui/generic-selector';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/core/components/ui/select';
import { useOpensAsSheet } from '@/core/hooks/useOpensAsSheet';

interface ManagementSelectProps {
  id: string;
  /** For a list that can get long, such as devices. Then it opens as a sheet with this title. */
  sheetTitle?: string;
  value: string;
  placeholder: string;
  disabled: boolean;
  onValueChange(value: string): void;
  options: { value: string; label: string }[];
}

export function ManagementSelect({
  id,
  sheetTitle,
  value,
  placeholder,
  disabled,
  onValueChange,
  options,
}: ManagementSelectProps) {
  const opensAsSheet = useOpensAsSheet(options.length);
  if (sheetTitle && opensAsSheet) {
    return (
      <GenericSelector
        id={id}
        label={sheetTitle}
        className="min-h-11"
        value={value}
        placeholder={placeholder}
        disabled={disabled || !options.length}
        onValueChange={onValueChange}
        availableOptions={options.map(option => option.value)}
        displayFormat={chosen => options.find(option => option.value === chosen)?.label ?? chosen}
      />
    );
  }
  return (
    <Select value={value} onValueChange={onValueChange} disabled={disabled || !options.length}>
      <SelectTrigger id={id} className="min-h-11 w-full text-left [overflow-wrap:anywhere]">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent className="w-(--radix-select-trigger-width)">
        {options.map(option => (
          <SelectItem
            key={option.value}
            value={option.value}
            className="min-h-11 [overflow-wrap:anywhere]"
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
