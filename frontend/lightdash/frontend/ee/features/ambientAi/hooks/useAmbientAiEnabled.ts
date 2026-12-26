// @ts-nocheck
import { CommercialFeatureFlags } from '@lightdash/common';
import useHealth from '../../../../hooks/health/useHealth';
import { useServerFeatureFlag } from '../../../../hooks/useServerOrClientFeatureFlag';
import useApp from '../../../../providers/App/useApp';





export const useAmbientAiEnabled = () => {
    const { data: health } = useHealth();
    const { user } = useApp();

    const { data: aiCopilotFlag } = useServerFeatureFlag(
        CommercialFeatureFlags.AiCopilot,
        { enabled: !!user.data },
    );
    return health?.ai.isAmbientAiEnabled || aiCopilotFlag?.enabled;
};
