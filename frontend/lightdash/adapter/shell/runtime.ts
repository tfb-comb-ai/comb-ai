


import * as React from "react";

export const isLightdashRuntimeSupported = () =>
  typeof (React as unknown as { useEffectEvent?: unknown }).useEffectEvent === "function" &&
  "Activity" in React;
