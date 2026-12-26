"use client";







import { useEffect, useRef, type ComponentProps } from "react";

import { CheckIcon, type CheckIconHandle } from "./check-icon";
import { CircleCheckIcon, type CircleCheckIconHandle } from "./circle-check-icon";

export { BellIcon as Bell } from "./bell-icon";
export { CopyIcon as Copy } from "./copy-icon";
export { DownloadIcon as Download } from "./download-icon";
export { EyeIcon as Eye } from "./eye-icon";
export { FilePlusIcon as FilePlus } from "./file-plus-icon";
export { FolderPlusIcon as FolderPlus } from "./folder-plus-icon";
export { HistoryIcon as History } from "./history-icon";
export { PanelLeftCloseIcon as PanelLeftClose } from "./panel-left-close-icon";
export { PanelLeftOpenIcon as PanelLeftOpen } from "./panel-left-open-icon";
export { PanelRightCloseIcon as PanelRightClose } from "./panel-right-close-icon";
export { PanelRightOpenIcon as PanelRightOpen } from "./panel-right-open-icon";
export { PlusIcon as Plus } from "./plus-icon";
export { RefreshCwIcon as RefreshCw } from "./refresh-cw-icon";
export { RotateCcwIcon as RotateCcw } from "./rotate-ccw-icon";
export { SendIcon as Send } from "./send-icon";
export { SettingsIcon as Settings } from "./settings-icon";
export { SparklesIcon as Sparkles } from "./sparkles-icon";
export { Trash2Icon as Trash2 } from "./trash-2-icon";
export { UploadIcon as Upload } from "./upload-icon";
export { WandSparklesIcon as WandSparkles } from "./wand-sparkles-icon";


export function CheckDraw(props: ComponentProps<typeof CheckIcon>) {
  const ref = useRef<CheckIconHandle>(null);

  useEffect(() => {
    ref.current?.startAnimation();
  }, []);
  return <CheckIcon ref={ref} {...props} />;
}


export function CircleCheckDraw(props: ComponentProps<typeof CircleCheckIcon>) {
  const ref = useRef<CircleCheckIconHandle>(null);

  useEffect(() => {
    ref.current?.startAnimation();
  }, []);
  return <CircleCheckIcon ref={ref} {...props} />;
}
