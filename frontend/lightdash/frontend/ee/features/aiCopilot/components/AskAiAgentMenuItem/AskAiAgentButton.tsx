// @ts-nocheck
// SHUZI-SHIM


import { ActionIcon, Tooltip } from "@mantine/core";
import { IconSparkles } from "@tabler/icons-react";
import { askAi, askAiLabel, askFor, useHasAskAiHost } from "@/lightdash/adapter/ask-ai";

export const AskAiAgentButton = ({ chartUuid, dashboardUuid, dataAppUuid }) => {
  const available = useHasAskAiHost();
  if (!available) return null;
  const label = askAiLabel();
  return (
    <Tooltip label={label} withinPortal>
      <ActionIcon
        variant="subtle"
        size="sm"
        color="gray"
        aria-label={label}
        data-slot="ask-ai-button"
        onClick={(event) => {
          event.stopPropagation();
          askAi(askFor({ chartUuid, dashboardUuid, dataAppUuid }));
        }}
      >
        <IconSparkles size={16} />
      </ActionIcon>
    </Tooltip>
  );
};
