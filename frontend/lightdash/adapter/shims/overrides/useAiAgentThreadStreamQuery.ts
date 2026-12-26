// @ts-nocheck
// SHUZI-SHIM




import { inertHook } from "@/lightdash/adapter/shims/inert";

const NO_PARTS: readonly never[] = Object.freeze([]);

export const useActiveAiAgentThreadStreamParts = () => NO_PARTS;
export const useAiAgentThreadMessageStreaming = inertHook;
export const useAiAgentThreadRecoveryActive = inertHook;
export const useAiAgentThreadStreamQuery = inertHook;
export const useAiAgentThreadStreaming = inertHook;
