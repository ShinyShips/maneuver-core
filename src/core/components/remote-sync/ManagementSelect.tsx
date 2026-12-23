import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/core/components/ui/select';

interface ManagementSelectProps {
  id: string;
  value: string;
  placeholder: string;
  disabled: boolean;
  onValueChange(value: string): void;
  options: { value: string; label: string }[];
}

export function ManagementSelect({
  id,
  value,
  placeholder,
  disabled,
  onValueChange,
  options,
}: ManagementSelectProps) {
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
