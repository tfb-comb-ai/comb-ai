"use client";

import { translate } from "@/i18n/runtime";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { WideChoice } from "@/lib/wide-decimals";





export function WideDecimalChoice({
  column,
  current,
  disabled,
  onApply,
}: {
  column: string;
  current?: WideChoice;
  disabled?: boolean;
  onApply: (choice: WideChoice) => void;
}) {
  const [mode, setMode] = useState<"round" | "text">(current === "text" ? "text" : "round");
  const [places, setPlaces] = useState(typeof current === "number" ? current : 6);
  const valid = Number.isInteger(places) && places >= 0 && places <= 37;
  return (
    <div className="flex flex-col gap-3 rounded-md border p-3" data-testid="wide-decimal-choice">
      <p className="text-sm font-medium">{translate("host:m_9439a2e0b48b", { v0: column })}</p>
      <RadioGroup value={mode} onValueChange={(value) => setMode(value as "round" | "text")}>
        <div className="flex items-start gap-2">
          <RadioGroupItem value="round" id="wide-round" className="mt-0.5" />
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <label htmlFor="wide-round" className="text-sm">
                {translate("host:m_b2dc4314dc2f")}
              </label>
              <Input
                type="number"
                min={0}
                max={37}
                className="h-8 w-20"
                aria-label={translate("host:m_b2dc4314dc2f")}
                value={places}
                disabled={mode !== "round"}
                onChange={(e) => setPlaces(Number(e.target.value))}
              />
            </div>
            <p className="text-muted-foreground text-xs">{translate("host:m_7943eb643a42")}</p>
          </div>
        </div>
        <div className="flex items-start gap-2">
          <RadioGroupItem value="text" id="wide-text" className="mt-0.5" />
          <div className="flex flex-col gap-1">
            <label htmlFor="wide-text" className="text-sm">
              {translate("host:m_123f57d6bb91")}
            </label>
            <p className="text-muted-foreground text-xs">{translate("host:m_0f65811ebc3a")}</p>
          </div>
        </div>
      </RadioGroup>
      <div>
        <Button
          size="sm"
          disabled={disabled || (mode === "round" && !valid)}
          onClick={() => onApply(mode === "text" ? "text" : places)}
        >
          {translate("host:m_3f394ab23da8")}
        </Button>
      </div>
    </div>
  );
}
