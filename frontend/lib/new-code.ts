





import { useState } from "react";

import { translate } from "@/i18n/runtime";

import { api, ApiError } from "./api";
import type { NewCodes, NewCodesRequest } from "./contracts.gen";

export type CodeKind = NewCodesRequest["kind"];


export const newCodes = (kind: CodeKind, names: string[], spaceId: string | null | undefined) =>
  api
    .post<NewCodes>("/codes", { kind, names, space_id: spaceId || null } satisfies NewCodesRequest)
    .then((result) => result.codes);

const given = new Map<string, string>();





export async function batchCodes(kind: CodeKind, names: string[], spaceId: string) {
  const key = (name: string) => [kind, spaceId, name.trim()].join("\u0000");
  const fresh = [...new Set(names.filter((name) => !given.has(key(name))))];
  if (fresh.length)
    (await newCodes(kind, fresh, spaceId)).forEach((code, i) => given.set(key(fresh[i]!), code));
  return names.map((name) => given.get(key(name))!);
}

export const releaseCode = (code: string) =>
  given.forEach((value, key) => value === code && given.delete(key));


const lost = (error: unknown) =>
  error instanceof ApiError ? error.status >= 500 : error instanceof TypeError;

const clashed = (error: unknown, code: string) =>
  error instanceof ApiError &&
  error.status === 409 &&
  (error.code === "EDIT_CONFLICT" ||
    error.code === "STASH_CONFLICT" ||
    error.message.includes(code));

export class NewCode {
  private held: { key: string; space: string; code: string } | null = null;

  private unsure = false;

  constructor(
    private readonly kind: CodeKind,
    private readonly allocate = newCodes,
  ) {}


  async get(name: string, spaceId: string | null | undefined): Promise<string> {
    const space = spaceId ?? "";
    const key = `${space}\u0000${name.trim()}`;
    if (this.held && (this.held.key === key || (this.unsure && this.held.space === space)))
      return this.held.code;
    const [code] = await this.allocate(this.kind, [name.trim()], spaceId);
    this.held = { key, space, code: code! };
    this.unsure = false;
    return code!;
  }


  async create<T>(
    name: string,
    spaceId: string | null | undefined,
    run: (code: string) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const code = await this.get(name, spaceId);
      try {
        const made = await run(code);
        this.reset();
        return made;
      } catch (error) {
        if (clashed(error, code)) {

          if (this.unsure) {
            this.reset();
            throw new Error(translate("host:m_26a1f4f43696"));
          }
          if (attempt === 0) {
            this.reset();
            continue;
          }
        }
        this.unsure = this.unsure || lost(error);
        throw error;
      }
    }
  }


  reset(): void {
    this.held = null;
    this.unsure = false;
  }
}





export const nameFromFile = (current: string, filled: string, label: string) =>
  current.trim() && current !== filled ? current : label;

export const useNewCode = (kind: CodeKind) => useState(() => new NewCode(kind))[0];
