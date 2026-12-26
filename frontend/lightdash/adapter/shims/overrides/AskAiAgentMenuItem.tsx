// @ts-nocheck
// SHUZI-SHIM



import { Menu } from "@mantine/core";
import { IconGauge, IconSparkles } from "@tabler/icons-react";
import { askAi, askAiLabel, askFor, useHasAskAiHost } from "@/lightdash/adapter/ask-ai";
import { perfFor, perfLabel, perfTargetFor, usePerfHost } from "@/lightdash/adapter/perf";

export const AskAiAgentMenuItem = ({ chartUuid, dashboardUuid, dataAppUuid }) => {
  const askAvailable = useHasAskAiHost();
  const perfAvailable = usePerfHost() && !dataAppUuid;
  if (!askAvailable && !perfAvailable) return null;
  return (
    <>
      {askAvailable && (
        <Menu.Item
          leftSection={<IconSparkles size={16} />}
          data-slot="ask-ai-menu-item"
          onClick={() => askAi(askFor({ chartUuid, dashboardUuid, dataAppUuid }))}
        >
          {askAiLabel()}
        </Menu.Item>
      )}
      {perfAvailable && (
        <Menu.Item
          leftSection={<IconGauge size={16} />}
          data-slot="perf-menu-item"
          disabled={!perfTargetFor({ chartUuid, dashboardUuid })}
          onClick={() => perfFor({ chartUuid, dashboardUuid })}
        >
          {perfLabel()}
        </Menu.Item>
      )}
    </>
  );
};
