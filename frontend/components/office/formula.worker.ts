



import { UniverSheetsCoreWorkerPreset } from "@univerjs/preset-sheets-core/worker";
import { createUniver, LocaleType } from "@univerjs/presets";

createUniver({
  locale: LocaleType.ZH_CN,
  locales: { [LocaleType.ZH_CN]: {} },
  presets: [UniverSheetsCoreWorkerPreset()],
});
