// @ts-nocheck
// SHUZI-SHIM


import {
  inertAction,
  inertComponent,
  inertConstant,
  inertFunction,
  inertHook,
  inertReducer,
  inertSlice,
} from "@/lightdash/adapter/shims/inert";

export const addReasoning = inertAction;
export const addToolCall = inertAction;
export const aiAgentThreadStreamSlice = inertSlice;
export const appendStepProgress = inertAction;
export const isAiAgentThreadStreamActive = inertAction;
export const isAiAgentThreadStreamRecoveryActive = inertAction;
export const markFirstToken = inertAction;
export const markStreamPolling = inertAction;
export const markStreamRecovering = inertAction;
export const markToolCallDecided = inertAction;
export const setError = inertAction;
export const setMessage = inertAction;
export const setParts = inertAction;
export const startStreaming = inertAction;
export const stopStreaming = inertAction;
