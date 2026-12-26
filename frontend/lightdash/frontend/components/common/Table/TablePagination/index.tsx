// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Text, SegmentedControl } from '@mantine/core';
import { type FC } from 'react';
import PaginateControl from '../../PaginateControl';
import { DEFAULT_PAGE_SIZE } from '../constants';
import { TableFooter } from '../Table.styles';
import { useTableContext } from '../useTableContext';

interface ResultCountProps {
    count: number;
}

export const ResultCount: FC<ResultCountProps> = ({ count }) => (
    <Text ml="auto" fz="xs">
        {count === 0 ? null : count === 1 ? '1 result' : `${count} results`}
    </Text>
);

const TablePagination: FC = () => {
const shuziBiLocale = shuziBiUseLocale();

    const {
        table,
        data,
        pagination,
        totalRowsCount,
        isInfiniteScrollEnabled,
        setIsInfiniteScrollEnabled,
    } = useTableContext();
    if (!(pagination?.show && data.length > DEFAULT_PAGE_SIZE) &&
        !(!isInfiniteScrollEnabled && table.getPageCount() > 1) &&
        !pagination?.showResultsTotal) return null; // SHUZI-PATCH

    return (
        <TableFooter>
            {pagination?.show && data.length > DEFAULT_PAGE_SIZE && (
                <SegmentedControl
                    data={[
                        { label: shuziBiTranslate("lightdash:ui_pages_e1b5ca71"), value: 'pages' },
                        { label: shuziBiTranslate("lightdash:ui_scroll_eabb3bb5"), value: 'scroll' },
                    ]}
                    value={isInfiniteScrollEnabled ? 'scroll' : 'pages'}
                    onChange={(value) => {
                        setIsInfiniteScrollEnabled(value === 'scroll');
                    }}
                />
            )}

            {!isInfiniteScrollEnabled && table.getPageCount() > 1 ? (
                <PaginateControl
                    currentPage={table.getState().pagination.pageIndex + 1}
                    totalPages={table.getPageCount()}
                    onPreviousPage={table.previousPage}
                    onNextPage={table.nextPage}
                    hasPreviousPage={table.getCanPreviousPage()}
                    hasNextPage={table.getCanNextPage()}
                />
            ) : pagination?.showResultsTotal ? (
                <ResultCount count={totalRowsCount} />
            ) : null}
        </TableFooter>
    );
};

export default TablePagination;
