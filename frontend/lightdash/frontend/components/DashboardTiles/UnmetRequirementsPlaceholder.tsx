// @ts-nocheck
import { Center } from '@mantine/core';
import { IconFilterExclamation } from '@tabler/icons-react';
import { type FC } from 'react';
import MantineIcon from '../common/MantineIcon';


const UnmetRequirementsPlaceholder: FC = () => (
    <Center h="100%" w="100%" data-testid="unmet-requirements-placeholder">
        <MantineIcon icon={IconFilterExclamation} size="xl" color="ldGray.4" />
    </Center>
);

export default UnmetRequirementsPlaceholder;
