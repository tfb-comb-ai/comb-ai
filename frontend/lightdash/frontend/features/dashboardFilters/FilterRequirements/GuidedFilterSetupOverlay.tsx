// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type WeekDay } from '@lightdash/common';
import { useDisclosure } from '@mantine/hooks';
import { IconFilterExclamation } from '@tabler/icons-react';
import { useMemo, type FC } from 'react';
import MantineModal from '../../../components/common/MantineModal';
import { useUiStrings } from '../../../ee/providers/Embed/useUiStrings';
import useDashboardContext from '../../../providers/Dashboard/useDashboardContext';
import GuidedFilterSetup, {
    GuidedFilterSetupProgress,
} from './GuidedFilterSetup';
import { getFilterRequirementRules } from './utils';

type Props = {

    className?: string;
    startOfWeek?: WeekDay;
    onDismiss: () => void;
};

const GuidedFilterSetupOverlay: FC<Props> = ({
    className,
    startOfWeek,
    onDismiss,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const getUiString = useUiStrings();



    const [isSubPopoverOpen, { open: openSubPopover, close: closeSubPopover }] =
        useDisclosure();

    const isLoadingDashboardFilters = useDashboardContext(
        (c) => c.isLoadingDashboardFilters,
    );
    const requiredFiltersNote = useDashboardContext(
        (c) => c.requiredFiltersNote,
    );
    const dashboardFilters = useDashboardContext((c) => c.dashboardFilters);

    const rules = useMemo(
        () => getFilterRequirementRules(dashboardFilters),
        [dashboardFilters],
    );




    if (isLoadingDashboardFilters) return null;

    return (
        <MantineModal
            opened
            onClose={onDismiss}
            title={getUiString('filters.required.modalTitle')}
            description={
                requiredFiltersNote ||
                getUiString('filters.required.modalDescription')
            }
            icon={IconFilterExclamation}
            size={420}
            bodyScrollAreaMaxHeight="min(400px, 45vh)"
            footer={
                <GuidedFilterSetupProgress
                    rules={rules}
                    onDismiss={onDismiss}
                />
            }
            modalRootProps={{
                centered: false,
                yOffset: 'max(170px, 20vh)',
                closeOnEscape: !isSubPopoverOpen,
                transitionProps: { duration: 0 },
                className,
            }}
            modalContentProps={{
                'aria-label': shuziBiTranslate("lightdash:native_filters_required_modalTitle"),
            }}
        >
            <GuidedFilterSetup
                rules={rules}
                startOfWeek={startOfWeek}
                onSubPopoverOpen={openSubPopover}
                onSubPopoverClose={closeSubPopover}
            />
        </MantineModal>
    );
};

export default GuidedFilterSetupOverlay;
