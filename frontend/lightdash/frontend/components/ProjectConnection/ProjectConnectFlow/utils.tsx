// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate } from "@/lightdash/adapter/i18n";
import { assertUnreachable, WarehouseTypes } from '@lightdash/common';
import { Avatar } from '@mantine/core';
import { IconDots } from '@tabler/icons-react';
import MantineIcon, { type MantineIconSize } from '../../common/MantineIcon';

import Athena from './Assets/athena.svg';
import BigQuery from './Assets/bigquery.svg';
import ClickHouse from './Assets/clickhouse.svg';
import Databricks from './Assets/databricks.svg';
import DuckDB from './Assets/duckdb.svg';
import PostgressLogo from './Assets/postgresql.svg';
import Redshift from './Assets/redshift.svg';
import Snowflake from './Assets/snowflake.svg';
import Trino from './Assets/trino.svg';
import {
    OtherWarehouse,
    type SelectedWarehouse,
    type WarehouseLabel,
} from './types';

export const WarehouseTypeLabels: WarehouseLabel[] = [
    {
        get label() { return shuziBiTranslate("lightdash:ui_bigquery_261b41df"); },
        key: WarehouseTypes.BIGQUERY,
        iconType: 'image',
        image: BigQuery,
    },
    {
        get label() { return shuziBiTranslate("lightdash:ui_trino_abf23c4e"); },
        key: WarehouseTypes.TRINO,
        iconType: 'image',
        image: Trino,
    },
    {
        get label() { return shuziBiTranslate("lightdash:ui_databricks_bf8cc094"); },
        key: WarehouseTypes.DATABRICKS,
        iconType: 'image',
        image: Databricks,
    },
    {
        get label() { return shuziBiTranslate("lightdash:ui_postgresql_cb97b83b"); },
        key: WarehouseTypes.POSTGRES,
        iconType: 'image',
        image: PostgressLogo,
    },
    {
        get label() { return shuziBiTranslate("lightdash:ui_redshift_5be3c984"); },
        key: WarehouseTypes.REDSHIFT,
        iconType: 'image',
        image: Redshift,
    },
    {
        get label() { return shuziBiTranslate("lightdash:ui_snowflake_9628961b"); },
        key: WarehouseTypes.SNOWFLAKE,
        iconType: 'image',
        image: Snowflake,
    },
    {
        get label() { return shuziBiTranslate("lightdash:ui_clickhouse_5baf5590"); },
        key: WarehouseTypes.CLICKHOUSE,
        iconType: 'image',
        image: ClickHouse,
    },
    {
        get label() { return shuziBiTranslate("lightdash:ui_athena_08d1ffa5"); },
        key: WarehouseTypes.ATHENA,
        iconType: 'image',
        image: Athena,
    },
    {
        get label() { return shuziBiTranslate("lightdash:ui_duckdb_75ef50f7"); },
        key: WarehouseTypes.DUCKDB,
        iconType: 'image',
        image: DuckDB,
    },
    {
        get label() { return shuziBiTranslate("lightdash:ui_other_18991a24"); },
        key: OtherWarehouse.Other,
        iconType: 'icon',
        Icon: IconDots,
    },
];

export const getWarehouseLabel = (key?: SelectedWarehouse) => {
    return WarehouseTypeLabels.find((w) => w.key === key)?.label ?? null;
};

export const getWarehouseIcon = (
    key?: SelectedWarehouse,
    size: MantineIconSize = 'md',
) => {
    const item = WarehouseTypeLabels.find((w) => w.key === key);
    if (!item) return null;

    switch (item.iconType) {
        case 'image':
            return <Avatar size={size} src={item.image} alt={item.label} />;
        case 'icon':
            return (
                <Avatar radius="xl" size={size} bg="transparent">
                    <MantineIcon size={size} icon={item.Icon} />
                </Avatar>
            );
        default:
            return assertUnreachable(item, 'Unknown icon type');
    }
};
