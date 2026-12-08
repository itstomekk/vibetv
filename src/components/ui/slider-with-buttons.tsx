/**
 * SliderWithButtons — A slider with +/- buttons for fine-grained control.
 * Wraps the base Slider component and adds decrement/increment buttons.
 */
import * as React from "react";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils";

interface SliderWithButtonsProps {
  value: number;
  onValueChange: (value: number) => void;
  min: number;
  max: number;
  step: number;
  className?: string;
}

export function SliderWithButtons({ value, onValueChange, min, max, step, className }: SliderWithButtonsProps) {
  const decrement = () => onValueChange(Math.max(min, value - step));
  const increment = () => onValueChange(Math.min(max, value + step));

  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      <Button type="button" variant="outline" size="icon" className="h-6 w-6 shrink-0" onClick={decrement} disabled={value <= min}>
        <Minus className="h-3 w-3" />
      </Button>
      <Slider value={[value]} onValueChange={([v]) => onValueChange(v)} min={min} max={max} step={step} className="flex-1" />
      <Button type="button" variant="outline" size="icon" className="h-6 w-6 shrink-0" onClick={increment} disabled={value >= max}>
        <Plus className="h-3 w-3" />
      </Button>
    </div>
  );
}
