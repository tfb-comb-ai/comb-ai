"use client";

import { Bot } from "lucide-react";

import {
  colorOf,
  initialOf,
  positionLabel,
  showTarget,
  type OfficePerson,
} from "@/lib/office/presence";
import { ot } from "@/lib/office/text";
import { cn } from "@/lib/utils";

const MAX = 4;


export function personLabel(person: OfficePerson): string {
  if (person.kind === "assistant") return ot.presenceAi();
  const where = positionLabel(person.position);
  const name = person.mine ? ot.presenceMine() : person.name || person.actor_id;
  return where ? ot.presenceAt(name, where) : ot.presenceOpen(name);
}





export function PresenceBar({
  people,
  onJump,
}: {
  people: OfficePerson[];
  onJump: (person: OfficePerson) => void;
}) {
  if (!people.length) return null;
  const shown = people.slice(0, MAX);
  const rest = people.length - shown.length;
  return (
    <div
      className="flex shrink-0 items-center pl-1.5"
      role="group"
      aria-label={ot.presenceTitle()}
      data-slot="office-presence"
    >
      {shown.map((person) => {
        const label = personLabel(person);
        const canJump = showTarget(person.position) !== null;
        return (
          <button
            key={person.client_id}
            type="button"
            className={cn(
              "ring-background -ml-1.5 flex size-6 items-center justify-center rounded-full text-[10px] font-medium text-white ring-2",
              person.kind === "assistant" && "animate-pulse",
              !canJump && "cursor-default",
            )}
            style={{ background: colorOf(person.actor_id, person.kind) }}
            title={canJump ? `${label}\n${ot.presenceJump()}` : label}
            aria-label={label}
            data-person={person.client_id}
            data-kind={person.kind}
            data-mine={person.mine || undefined}
            onClick={() => canJump && onJump(person)}
          >
            {person.kind === "assistant" ? (
              <Bot className="size-3.5" />
            ) : (
              initialOf(person.name || person.actor_id)
            )}
          </button>
        );
      })}
      {rest > 0 ? (
        <span
          className="bg-muted text-muted-foreground ring-background -ml-1.5 flex size-6 items-center justify-center rounded-full text-[10px] ring-2"
          title={people.slice(MAX).map(personLabel).join("\n")}
        >
          +{rest}
        </span>
      ) : null}
    </div>
  );
}
