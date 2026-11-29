import { useId } from "react";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";

export function Range({
  label,
  value,
  min,
  max,
  step = 0.01,
  onChange,
  suffix = "",
  disabled = false,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  suffix?: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="space-y-3 py-2">
      <div className="flex items-center justify-between gap-3 text-xs">
        <Label id={id} className="font-normal text-muted-foreground">
          {label}
        </Label>
        <output className="tabular-nums">
          {Number(value.toFixed(3))}
          {suffix}
        </output>
      </div>
      <Slider
        aria-labelledby={id}
        min={min}
        max={max}
        step={step}
        value={[value]}
        disabled={disabled}
        onValueChange={([next]) => onChange(next)}
      />
    </div>
  );
}
