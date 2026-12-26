import type { Deck } from "../vendor/what-iff/pptx/deck-model";





export class DeckHistory {
  private past: Deck[] = [];
  private future: Deck[] = [];
  private lastKey: string | null = null;
  private lastAt = 0;

  constructor(
    private readonly limit = 200,
    private readonly mergeMs = 800,
  ) {}

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }


  push(before: Deck, key?: string, now = Date.now()): void {
    const merge = key !== undefined && key === this.lastKey && now - this.lastAt < this.mergeMs;
    this.lastKey = key ?? null;
    this.lastAt = now;
    this.future = [];
    if (merge && this.past.length) return;
    this.past.push(before);
    if (this.past.length > this.limit) this.past.shift();
  }

  undo(current: Deck): Deck | null {
    const previous = this.past.pop();
    if (!previous) return null;
    this.future.push(current);
    this.lastKey = null;
    return previous;
  }

  redo(current: Deck): Deck | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(current);
    this.lastKey = null;
    return next;
  }
}
