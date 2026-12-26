// @ts-nocheck
import { type DataAppVizField } from '@lightdash/common';
import { Badge } from '@mantine/core';
import { type FC } from 'react';
import { LD_FIELD_COLORS } from '../../../theme';






const FIELD_TYPE_COLORS: Record<
    DataAppVizField['type'],
    { bg: string; color: string }
> = {
    dimension: LD_FIELD_COLORS.dimension,
    metric: LD_FIELD_COLORS.metric,
    series: LD_FIELD_COLORS.DEFAULT,
    column: LD_FIELD_COLORS.DEFAULT,
};

const DataAppVizFieldTypeBadge: FC<{ type: DataAppVizField['type'] }> = ({
    type,
}) => {
    const colors = FIELD_TYPE_COLORS[type];
    return (
        <Badge size="xs" bg={colors.bg} c={colors.color}>
            {type}
        </Badge>
    );
};

export default DataAppVizFieldTypeBadge;
