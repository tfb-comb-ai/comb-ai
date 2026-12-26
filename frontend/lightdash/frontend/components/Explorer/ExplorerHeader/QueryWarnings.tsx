// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type QueryWarning } from '@lightdash/common';
import {
    Box,
    Divider,
    Stack,
    Title,
    ActionIcon,
    Popover,
    Tooltip,
} from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';
import MarkdownPreview from '@uiw/react-markdown-preview';
import { Fragment, useState, type FC } from 'react';
import rehypeExternalLinks from 'rehype-external-links';
import { sanitizeMarkdown } from '@/lightdash/adapter/shims/markdown'; // SHUZI-PATCH
import MantineIcon from '../../common/MantineIcon';
import PaginateControl from '../../common/PaginateControl';

const WARNINGS_PER_PAGE = 3;

type QueryWarningsProps = {
    queryWarnings: QueryWarning[];
};

const QueryWarnings: FC<QueryWarningsProps> = ({ queryWarnings }) => {
const shuziBiLocale = shuziBiUseLocale();

const [warningsPopoverOpened, setWarningsPopoverOpened] = useState(false);
    const [warningsPage, setWarningsPage] = useState(1);

    return (
        <Popover
            opened={warningsPopoverOpened}
            onClose={() => setWarningsPopoverOpened(false)}
            position="bottom"
            width={400}
            withArrow
        >
            <Popover.Target>
                <Tooltip label={shuziBiTranslate("lightdash:ui_query_warnings_5e1d791b")}>
                    <ActionIcon
                        color="yellow"
                        onClick={() => {
                            setWarningsPopoverOpened((o) => !o);
                            if (!warningsPopoverOpened) {
                                setWarningsPage(1);
                            }
                        }}
                    >
                        <MantineIcon icon={IconAlertCircle} />
                    </ActionIcon>
                </Tooltip>
            </Popover.Target>
            <Popover.Dropdown>
                <Title order={6}><ShuziBiText i18nKey="lightdash:ui_query_warnings_5e1d791b" /></Title>
                <Stack gap="xs" mt={'md'}>
                    {queryWarnings
                        .slice(
                            (warningsPage - 1) * WARNINGS_PER_PAGE,
                            warningsPage * WARNINGS_PER_PAGE,
                        )
                        .map((warning, index, array) => (
                            <Fragment key={index}>
                                <Box>
                                    <MarkdownPreview
                                        source={warning.message}
                                        rehypePlugins={[
                                            ...sanitizeMarkdown(), // SHUZI-PATCH
                                            [
                                                rehypeExternalLinks,
                                                { target: '_blank' },
                                            ],
                                        ]}
                                        style={{
                                            fontSize: 'small',
                                        }}
                                    />
                                </Box>
                                {index < array.length - 1 && (
                                    <Divider color="ldGray.2" />
                                )}
                            </Fragment>
                        ))}
                </Stack>
                {queryWarnings.length > WARNINGS_PER_PAGE && (
                    <Box mt="md">
                        <PaginateControl
                            currentPage={warningsPage}
                            totalPages={Math.ceil(
                                queryWarnings.length / WARNINGS_PER_PAGE,
                            )}
                            onPreviousPage={() =>
                                setWarningsPage((p) => Math.max(1, p - 1))
                            }
                            hasPreviousPage={warningsPage > 1}
                            onNextPage={() =>
                                setWarningsPage((p) =>
                                    Math.min(
                                        Math.ceil(
                                            queryWarnings.length /
                                                WARNINGS_PER_PAGE,
                                        ),
                                        p + 1,
                                    ),
                                )
                            }
                            hasNextPage={
                                warningsPage <
                                Math.ceil(
                                    queryWarnings.length / WARNINGS_PER_PAGE,
                                )
                            }
                            justify="center"
                        />
                    </Box>
                )}
            </Popover.Dropdown>
        </Popover>
    );
};

export default QueryWarnings;
