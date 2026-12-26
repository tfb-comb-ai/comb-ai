"use client";

import { Bot, Check, ListChecks, Zap, type LucideIcon } from "lucide-react";
import { Sparkles } from "@/components/icons/animated";

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLocale } from "@/i18n/provider";
import { useAutoApply, writeAutoApply } from "@/lib/assistant/auto-apply";
import { t as editText } from "@/lib/assistant/edit-text";
import { modelBrand, shortModelName } from "@/lib/assistant/model-brand";
import {
  effectiveModelId,
  resolveChoice,
  thinkingLevels,
  type Choice,
} from "@/lib/assistant/options";
import { t } from "@/lib/assistant/text";
import type { ChatOptions } from "@/lib/assistant.gen";
import { cn } from "@/lib/utils";






export const TOOL_BUTTON =
  "text-muted-foreground hover:bg-accent hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-1.5 text-xs font-medium outline-none transition-[color,background-color,transform] duration-150 focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50";
export const SWAP_IN = "animate-in fade-in zoom-in-75 duration-200 motion-reduce:animate-none";

function BrandIcon({
  model,
  className,
}: {
  model: { label: string; provider?: string | null } | undefined;
  className?: string;
}) {
  const brand = model ? modelBrand(model) : null;
  if (!brand) return <Bot className={cn("size-4 shrink-0", className)} aria-hidden />;
  return (

    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={brand.src}
      alt=""
      aria-hidden
      className={cn("size-4 shrink-0", brand.mono && "dark:invert", className)}
    />
  );
}







function ModelPicker({
  options,
  choice,
  onPick,
}: {
  options: ChatOptions;
  choice: Choice;
  onPick: (next: Choice) => void;
}) {
  const fallback = options.models.find((m) => m.id === effectiveModelId(options, { model: null }));
  const chosen = choice.model ? options.models.find((m) => m.id === choice.model) : undefined;
  const levels = thinkingLevels(options, choice);
  const levelDefault = levels.find((l) => l.id === (chosen ?? fallback)?.thinking_default)?.label;
  const pickModel = (model: string | null) =>
    onPick(resolveChoice(options, { model, thinking: choice.thinking }));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={TOOL_BUTTON}
        aria-label={t.chatModelLabel()}
        title={chosen?.label ?? t.modelAutoHint(fallback?.label ?? "—")}
        data-slot="model-picker"
      >
        <span key={choice.model ?? "auto"} className={cn("flex", SWAP_IN)}>

          {chosen ? <BrandIcon model={chosen} /> : <Sparkles className="size-4" aria-hidden />}
        </span>
        <span className="hidden max-w-28 truncate @[22rem]/composer:inline">
          {chosen ? shortModelName(chosen.label) : t.auto()}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72 p-1.5">
        <div className="max-h-[min(22rem,50vh)] overflow-y-auto">
          <ModelRow
            icon={<Sparkles className="size-4" aria-hidden />}
            title={t.auto()}
            badge={t.recommended()}
            hint={t.modelAutoHint(fallback?.label ?? "—")}
            selected={!choice.model}
            value="auto"
            onSelect={() => pickModel(null)}
          />
          {options.models.map((model) => (
            <ModelRow
              key={model.id}
              icon={<BrandIcon model={model} />}
              title={model.label}
              hint={model.provider}
              selected={choice.model === model.id}
              value={model.id}
              onSelect={() => pickModel(model.id)}
            />
          ))}
        </div>
        {levels.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-muted-foreground px-2 py-1 text-xs font-normal">
              {t.thinkingLabel()}
            </DropdownMenuLabel>
            <div className="bg-muted flex gap-0.5 rounded-lg p-0.5" data-slot="thinking-levels">
              {[{ id: null, label: t.thinkingProviderDefault() }, ...levels].map((level) => {
                const on = (choice.thinking ?? null) === level.id;
                return (
                  <DropdownMenuItem
                    key={level.id ?? "default"}
                    data-level={level.id ?? "default"}
                    aria-checked={on}

                    onSelect={(event) => {
                      event.preventDefault();
                      onPick({
                        model: choice.model,
                        ...(level.id ? { thinking: level.id } : {}),
                      });
                    }}
                    className={cn(
                      "min-w-0 flex-1 justify-center rounded-md px-1 py-1 text-xs transition-colors",
                      on && "bg-background focus:bg-background font-medium shadow-xs",
                    )}
                  >
                    <span className="truncate">{level.label}</span>
                  </DropdownMenuItem>
                );
              })}
            </div>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ModelRow({
  icon,
  title,
  badge,
  hint,
  selected,
  value,
  onSelect,
}: {
  icon: React.ReactNode;
  title: string;
  badge?: string;
  hint?: string | null;
  selected: boolean;
  value: string;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem
      className="items-start gap-2.5 rounded-lg px-2 py-1.5"
      data-model={value}
      aria-checked={selected}
      onSelect={onSelect}
    >
      <span className="bg-muted mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-sm">
          <span className="truncate">{title}</span>
          {badge ? <span className="text-muted-foreground shrink-0 text-xs">{badge}</span> : null}
        </span>
        {hint ? <span className="text-muted-foreground block truncate text-xs">{hint}</span> : null}
      </span>
      {selected ? <Check className="mt-1.5 size-4 shrink-0" aria-hidden /> : null}
    </DropdownMenuItem>
  );
}





function ModePicker({
  plan,
  onPlan,
  autoApplyAllowed,
}: {
  plan: boolean;
  onPlan: (plan: boolean) => void;
  autoApplyAllowed: boolean;
}) {
  const autoApply = useAutoApply();
  const Icon = plan ? ListChecks : Zap;
  const modes: [boolean, LucideIcon, string, string][] = [
    [false, Zap, t.auto(), t.runAutoHint()],
    [true, ListChecks, t.plan(), t.runPlanHint()],
  ];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(TOOL_BUTTON, plan && "bg-primary/10 text-primary hover:text-primary")}
        aria-label={t.runMode()}
        title={t.runMode()}
        data-slot="mode-picker"
        data-plan={plan}
      >
        <Icon key={String(plan)} className={cn("size-4", SWAP_IN)} aria-hidden />
        <span className="hidden @[26rem]/composer:inline">{plan ? t.plan() : t.auto()}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72 p-1.5">
        <DropdownMenuLabel className="text-muted-foreground px-2 py-1 text-xs font-normal">
          {t.runMode()}
        </DropdownMenuLabel>
        {modes.map(([value, ModeIcon, title, hint]) => (
          <DropdownMenuItem
            key={String(value)}
            className="items-start gap-2.5 rounded-lg px-2 py-1.5"
            data-mode={value ? "plan" : "auto"}
            aria-checked={plan === value}
            onSelect={() => onPlan(value)}
          >
            <ModeIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block text-sm">{title}</span>
              <span className="text-muted-foreground block text-xs leading-snug">{hint}</span>
            </span>
            {plan === value ? <Check className="mt-0.5 size-4 shrink-0" aria-hidden /> : null}
          </DropdownMenuItem>
        ))}
        {autoApplyAllowed ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem
              checked={autoApply && !plan}
              disabled={plan}
              title={editText.autoApplyHint()}
              data-slot="auto-apply-toggle"
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={(checked) => writeAutoApply(checked === true)}
            >
              <span className="min-w-0">
                <span className="block text-sm">{editText.autoApplyLabel()}</span>
                <span className="text-muted-foreground block text-xs leading-snug">
                  {editText.autoApplyHint()}
                </span>
              </span>
            </DropdownMenuCheckboxItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}


export function ChoiceBar({
  options,
  choice,
  onPick,
  plan,
  onPlan,
}: {
  options: ChatOptions;
  choice: Choice;
  onPick: (next: Choice) => void;
  plan: boolean;
  onPlan: (plan: boolean) => void;
}) {
  useLocale();
  return (
    <div className="flex min-w-0 items-center gap-0.5" data-slot="choice-bar">
      <ModePicker
        plan={plan}
        onPlan={onPlan}
        autoApplyAllowed={options.auto_apply_allowed === true}
      />
      {options.models.length > 0 ? (
        <ModelPicker options={options} choice={choice} onPick={onPick} />
      ) : null}
    </div>
  );
}
