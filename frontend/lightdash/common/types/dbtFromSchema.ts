// @ts-nocheck



export interface MySchema {



    metadata: {
        dbt_schema_version?: string;
        dbt_version?: string;
        generated_at?: string;
        invocation_id?: string | null;
        env?: {
            [k: string]: string;
        };



        project_id?: string | null;



        user_id?: string | null;



        send_anonymous_usage_stats?: boolean | null;



        adapter_type?: string | null;
    };



    nodes: {
        [k: string]:
            | CompiledAnalysisNode
            | CompiledSingularTestNode
            | CompiledModelNode
            | CompiledHookNode
            | CompiledRPCNode
            | CompiledSqlNode
            | CompiledGenericTestNode
            | CompiledSeedNode
            | CompiledSnapshotNode
            | ParsedAnalysisNode
            | ParsedSingularTestNode
            | ParsedHookNode
            | ParsedModelNode
            | ParsedRPCNode
            | ParsedSqlNode
            | ParsedGenericTestNode
            | ParsedSeedNode
            | ParsedSnapshotNode;
    };



    sources: {
        [k: string]: ParsedSourceDefinition;
    };



    macros: {
        [k: string]: ParsedMacro;
    };



    docs: {
        [k: string]: ParsedDocumentation;
    };



    exposures: {
        [k: string]: ParsedExposure;
    };



    metrics: {
        [k: string]: ParsedMetric;
    };



    selectors: {
        [k: string]: unknown;
    };



    disabled?: {
        [k: string]: (
            | CompiledAnalysisNode
            | CompiledSingularTestNode
            | CompiledModelNode
            | CompiledHookNode
            | CompiledRPCNode
            | CompiledSqlNode
            | CompiledGenericTestNode
            | CompiledSeedNode
            | CompiledSnapshotNode
            | ParsedAnalysisNode
            | ParsedSingularTestNode
            | ParsedHookNode
            | ParsedModelNode
            | ParsedRPCNode
            | ParsedSqlNode
            | ParsedGenericTestNode
            | ParsedSeedNode
            | ParsedSnapshotNode
            | ParsedSourceDefinition
        )[];
    } | null;



    parent_map?: {
        [k: string]: string[];
    } | null;



    child_map?: {
        [k: string]: string[];
    } | null;
}



export interface CompiledAnalysisNode {
    compiled: boolean;
    database?: string | null;
    schema: string;
    fqn: string[];
    unique_id: string;
    raw_code: string;
    language: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    resource_type: 'analysis';
    alias: string;
    checksum: FileHash;



    config?: {
        enabled?: boolean;
        alias?: string | null;
        schema?: string | null;
        database?: string | null;
        tags?: string[] | string;
        meta?: {
            [k: string]: unknown;
        };
        materialized?: string;
        incremental_strategy?: string | null;
        persist_docs?: {
            [k: string]: unknown;
        };
        'post-hook'?: Hook[];
        'pre-hook'?: Hook[];
        quoting?: {
            [k: string]: unknown;
        };
        column_types?: {
            [k: string]: unknown;
        };
        full_refresh?: boolean | null;
        unique_key?: string | string[] | null;
        on_schema_change?: string | null;
        grants?: {
            [k: string]: unknown;
        };
        packages?: string[];



        docs?: {
            show?: boolean;
            node_color?: string | null;
        };
        [k: string]: unknown;
    };
    tags?: string[];
    refs?: string[][];
    sources?: string[][];
    metrics?: string[][];



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    description?: string;
    columns?: {
        [k: string]: ColumnInfo;
    };
    meta?: {
        [k: string]: unknown;
    };



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    patch_path?: string | null;
    compiled_path?: string | null;
    build_path?: string | null;
    deferred?: boolean;
    unrendered_config?: {
        [k: string]: unknown;
    };
    created_at?: number;
    config_call_dict?: {
        [k: string]: unknown;
    };
    compiled_code?: string | null;
    extra_ctes_injected?: boolean;
    extra_ctes?: InjectedCTE[];
    relation_name?: string | null;
}



export interface FileHash {
    name: string;
    checksum: string;
}



export interface Hook {
    sql: string;
    transaction?: boolean;
    index?: number | null;
}



export interface ColumnInfo {
    name: string;
    description?: string;
    meta?: {
        [k: string]: unknown;
    };
    data_type?: string | null;
    quote?: boolean | null;
    tags?: string[];
    [k: string]: unknown;
}



export interface InjectedCTE {
    id: string;
    sql: string;
}



export interface CompiledSingularTestNode {
    compiled: boolean;
    database?: string | null;
    schema: string;
    fqn: string[];
    unique_id: string;
    raw_code: string;
    language: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    resource_type: 'test';
    alias: string;
    checksum: FileHash;



    config?: {
        enabled?: boolean;
        alias?: string | null;
        schema?: string | null;
        database?: string | null;
        tags?: string[] | string;
        meta?: {
            [k: string]: unknown;
        };
        materialized?: string;
        severity?: string;
        store_failures?: boolean | null;
        where?: string | null;
        limit?: number | null;
        fail_calc?: string;
        warn_if?: string;
        error_if?: string;
        [k: string]: unknown;
    };
    tags?: string[];
    refs?: string[][];
    sources?: string[][];
    metrics?: string[][];



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    description?: string;
    columns?: {
        [k: string]: ColumnInfo;
    };
    meta?: {
        [k: string]: unknown;
    };



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    patch_path?: string | null;
    compiled_path?: string | null;
    build_path?: string | null;
    deferred?: boolean;
    unrendered_config?: {
        [k: string]: unknown;
    };
    created_at?: number;
    config_call_dict?: {
        [k: string]: unknown;
    };
    compiled_code?: string | null;
    extra_ctes_injected?: boolean;
    extra_ctes?: InjectedCTE[];
    relation_name?: string | null;
}



export interface CompiledModelNode {
    compiled: boolean;
    database?: string | null;
    schema: string;
    fqn: string[];
    unique_id: string;
    raw_code: string;
    language: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    resource_type: 'model';
    alias: string;
    checksum: FileHash;



    config?: {
        enabled?: boolean;
        alias?: string | null;
        schema?: string | null;
        database?: string | null;
        tags?: string[] | string;
        meta?: {
            [k: string]: unknown;
        };
        materialized?: string;
        incremental_strategy?: string | null;
        persist_docs?: {
            [k: string]: unknown;
        };
        'post-hook'?: Hook[];
        'pre-hook'?: Hook[];
        quoting?: {
            [k: string]: unknown;
        };
        column_types?: {
            [k: string]: unknown;
        };
        full_refresh?: boolean | null;
        unique_key?: string | string[] | null;
        on_schema_change?: string | null;
        grants?: {
            [k: string]: unknown;
        };
        packages?: string[];



        docs?: {
            show?: boolean;
            node_color?: string | null;
        };
        [k: string]: unknown;
        snowflake_warehouse?: string;
        databricks_compute?: string;
    };
    tags?: string[];
    refs?: string[][];
    sources?: string[][];
    metrics?: string[][];



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    description?: string;
    columns?: {
        [k: string]: ColumnInfo;
    };
    meta?: {
        [k: string]: unknown;
    };



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    patch_path?: string | null;
    compiled_path?: string | null;
    build_path?: string | null;
    deferred?: boolean;
    unrendered_config?: {
        [k: string]: unknown;
    };
    created_at?: number;
    config_call_dict?: {
        [k: string]: unknown;
    };
    compiled_code?: string | null;
    extra_ctes_injected?: boolean;
    extra_ctes?: InjectedCTE[];
    relation_name?: string | null;
}



export interface CompiledHookNode {
    compiled: boolean;
    database?: string | null;
    schema: string;
    fqn: string[];
    unique_id: string;
    raw_code: string;
    language: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    resource_type: 'operation';
    alias: string;
    checksum: FileHash;



    config?: {
        enabled?: boolean;
        alias?: string | null;
        schema?: string | null;
        database?: string | null;
        tags?: string[] | string;
        meta?: {
            [k: string]: unknown;
        };
        materialized?: string;
        incremental_strategy?: string | null;
        persist_docs?: {
            [k: string]: unknown;
        };
        'post-hook'?: Hook[];
        'pre-hook'?: Hook[];
        quoting?: {
            [k: string]: unknown;
        };
        column_types?: {
            [k: string]: unknown;
        };
        full_refresh?: boolean | null;
        unique_key?: string | string[] | null;
        on_schema_change?: string | null;
        grants?: {
            [k: string]: unknown;
        };
        packages?: string[];



        docs?: {
            show?: boolean;
            node_color?: string | null;
        };
        [k: string]: unknown;
    };
    tags?: string[];
    refs?: string[][];
    sources?: string[][];
    metrics?: string[][];



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    description?: string;
    columns?: {
        [k: string]: ColumnInfo;
    };
    meta?: {
        [k: string]: unknown;
    };



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    patch_path?: string | null;
    compiled_path?: string | null;
    build_path?: string | null;
    deferred?: boolean;
    unrendered_config?: {
        [k: string]: unknown;
    };
    created_at?: number;
    config_call_dict?: {
        [k: string]: unknown;
    };
    compiled_code?: string | null;
    extra_ctes_injected?: boolean;
    extra_ctes?: InjectedCTE[];
    relation_name?: string | null;
    index?: number | null;
}



export interface CompiledRPCNode {
    compiled: boolean;
    database?: string | null;
    schema: string;
    fqn: string[];
    unique_id: string;
    raw_code: string;
    language: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    resource_type: 'rpc';
    alias: string;
    checksum: FileHash;



    config?: {
        enabled?: boolean;
        alias?: string | null;
        schema?: string | null;
        database?: string | null;
        tags?: string[] | string;
        meta?: {
            [k: string]: unknown;
        };
        materialized?: string;
        incremental_strategy?: string | null;
        persist_docs?: {
            [k: string]: unknown;
        };
        'post-hook'?: Hook[];
        'pre-hook'?: Hook[];
        quoting?: {
            [k: string]: unknown;
        };
        column_types?: {
            [k: string]: unknown;
        };
        full_refresh?: boolean | null;
        unique_key?: string | string[] | null;
        on_schema_change?: string | null;
        grants?: {
            [k: string]: unknown;
        };
        packages?: string[];



        docs?: {
            show?: boolean;
            node_color?: string | null;
        };
        [k: string]: unknown;
    };
    tags?: string[];
    refs?: string[][];
    sources?: string[][];
    metrics?: string[][];



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    description?: string;
    columns?: {
        [k: string]: ColumnInfo;
    };
    meta?: {
        [k: string]: unknown;
    };



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    patch_path?: string | null;
    compiled_path?: string | null;
    build_path?: string | null;
    deferred?: boolean;
    unrendered_config?: {
        [k: string]: unknown;
    };
    created_at?: number;
    config_call_dict?: {
        [k: string]: unknown;
    };
    compiled_code?: string | null;
    extra_ctes_injected?: boolean;
    extra_ctes?: InjectedCTE[];
    relation_name?: string | null;
}



export interface CompiledSqlNode {
    compiled: boolean;
    database?: string | null;
    schema: string;
    fqn: string[];
    unique_id: string;
    raw_code: string;
    language: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    resource_type: 'sql operation';
    alias: string;
    checksum: FileHash;



    config?: {
        enabled?: boolean;
        alias?: string | null;
        schema?: string | null;
        database?: string | null;
        tags?: string[] | string;
        meta?: {
            [k: string]: unknown;
        };
        materialized?: string;
        incremental_strategy?: string | null;
        persist_docs?: {
            [k: string]: unknown;
        };
        'post-hook'?: Hook[];
        'pre-hook'?: Hook[];
        quoting?: {
            [k: string]: unknown;
        };
        column_types?: {
            [k: string]: unknown;
        };
        full_refresh?: boolean | null;
        unique_key?: string | string[] | null;
        on_schema_change?: string | null;
        grants?: {
            [k: string]: unknown;
        };
        packages?: string[];



        docs?: {
            show?: boolean;
            node_color?: string | null;
        };
        [k: string]: unknown;
    };
    tags?: string[];
    refs?: string[][];
    sources?: string[][];
    metrics?: string[][];



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    description?: string;
    columns?: {
        [k: string]: ColumnInfo;
    };
    meta?: {
        [k: string]: unknown;
    };



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    patch_path?: string | null;
    compiled_path?: string | null;
    build_path?: string | null;
    deferred?: boolean;
    unrendered_config?: {
        [k: string]: unknown;
    };
    created_at?: number;
    config_call_dict?: {
        [k: string]: unknown;
    };
    compiled_code?: string | null;
    extra_ctes_injected?: boolean;
    extra_ctes?: InjectedCTE[];
    relation_name?: string | null;
}



export interface CompiledGenericTestNode {
    test_metadata: TestMetadata;
    compiled: boolean;
    database?: string | null;
    schema: string;
    fqn: string[];
    unique_id: string;
    raw_code: string;
    language: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    resource_type: 'test';
    alias: string;
    checksum: FileHash;



    config?: {
        enabled?: boolean;
        alias?: string | null;
        schema?: string | null;
        database?: string | null;
        tags?: string[] | string;
        meta?: {
            [k: string]: unknown;
        };
        materialized?: string;
        severity?: string;
        store_failures?: boolean | null;
        where?: string | null;
        limit?: number | null;
        fail_calc?: string;
        warn_if?: string;
        error_if?: string;
        [k: string]: unknown;
    };
    tags?: string[];
    refs?: string[][];
    sources?: string[][];
    metrics?: string[][];



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    description?: string;
    columns?: {
        [k: string]: ColumnInfo;
    };
    meta?: {
        [k: string]: unknown;
    };



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    patch_path?: string | null;
    compiled_path?: string | null;
    build_path?: string | null;
    deferred?: boolean;
    unrendered_config?: {
        [k: string]: unknown;
    };
    created_at?: number;
    config_call_dict?: {
        [k: string]: unknown;
    };
    compiled_code?: string | null;
    extra_ctes_injected?: boolean;
    extra_ctes?: InjectedCTE[];
    relation_name?: string | null;
    column_name?: string | null;
    file_key_name?: string | null;
}



export interface TestMetadata {
    name: string;
    kwargs?: {
        [k: string]: unknown;
    };
    namespace?: string | null;
}



export interface CompiledSeedNode {
    compiled: boolean;
    database?: string | null;
    schema: string;
    fqn: string[];
    unique_id: string;
    raw_code: string;
    language: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    resource_type: 'seed';
    alias: string;
    checksum: FileHash;



    config?: {
        enabled?: boolean;
        alias?: string | null;
        schema?: string | null;
        database?: string | null;
        tags?: string[] | string;
        meta?: {
            [k: string]: unknown;
        };
        materialized?: string;
        incremental_strategy?: string | null;
        persist_docs?: {
            [k: string]: unknown;
        };
        'post-hook'?: Hook[];
        'pre-hook'?: Hook[];
        quoting?: {
            [k: string]: unknown;
        };
        column_types?: {
            [k: string]: unknown;
        };
        full_refresh?: boolean | null;
        unique_key?: string | string[] | null;
        on_schema_change?: string | null;
        grants?: {
            [k: string]: unknown;
        };
        packages?: string[];



        docs?: {
            show?: boolean;
            node_color?: string | null;
        };
        quote_columns?: boolean | null;
        [k: string]: unknown;
    };
    tags?: string[];
    refs?: string[][];
    sources?: string[][];
    metrics?: string[][];



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    description?: string;
    columns?: {
        [k: string]: ColumnInfo;
    };
    meta?: {
        [k: string]: unknown;
    };



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    patch_path?: string | null;
    compiled_path?: string | null;
    build_path?: string | null;
    deferred?: boolean;
    unrendered_config?: {
        [k: string]: unknown;
    };
    created_at?: number;
    config_call_dict?: {
        [k: string]: unknown;
    };
    compiled_code?: string | null;
    extra_ctes_injected?: boolean;
    extra_ctes?: InjectedCTE[];
    relation_name?: string | null;
}



export interface CompiledSnapshotNode {
    compiled: boolean;
    database?: string | null;
    schema: string;
    fqn: string[];
    unique_id: string;
    raw_code: string;
    language: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    resource_type: 'snapshot';
    alias: string;
    checksum: FileHash;



    config?: {
        enabled?: boolean;
        alias?: string | null;
        schema?: string | null;
        database?: string | null;
        tags?: string[] | string;
        meta?: {
            [k: string]: unknown;
        };
        materialized?: string;
        incremental_strategy?: string | null;
        persist_docs?: {
            [k: string]: unknown;
        };
        'post-hook'?: Hook[];
        'pre-hook'?: Hook[];
        quoting?: {
            [k: string]: unknown;
        };
        column_types?: {
            [k: string]: unknown;
        };
        full_refresh?: boolean | null;
        unique_key?: string | string[] | null;
        on_schema_change?: string | null;
        grants?: {
            [k: string]: unknown;
        };
        packages?: string[];



        docs?: {
            show?: boolean;
            node_color?: string | null;
        };
        [k: string]: unknown;
    };
    tags?: string[];
    refs?: string[][];
    sources?: string[][];
    metrics?: string[][];



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    description?: string;
    columns?: {
        [k: string]: ColumnInfo;
    };
    meta?: {
        [k: string]: unknown;
    };



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    patch_path?: string | null;
    compiled_path?: string | null;
    build_path?: string | null;
    deferred?: boolean;
    unrendered_config?: {
        [k: string]: unknown;
    };
    created_at?: number;
    config_call_dict?: {
        [k: string]: unknown;
    };
    compiled_code?: string | null;
    extra_ctes_injected?: boolean;
    extra_ctes?: InjectedCTE[];
    relation_name?: string | null;
}



export interface ParsedAnalysisNode {
    database?: string | null;
    schema: string;
    fqn: string[];
    unique_id: string;
    raw_code: string;
    language: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    resource_type: 'analysis';
    alias: string;
    checksum: FileHash;



    config?: {
        enabled?: boolean;
        alias?: string | null;
        schema?: string | null;
        database?: string | null;
        tags?: string[] | string;
        meta?: {
            [k: string]: unknown;
        };
        materialized?: string;
        incremental_strategy?: string | null;
        persist_docs?: {
            [k: string]: unknown;
        };
        'post-hook'?: Hook[];
        'pre-hook'?: Hook[];
        quoting?: {
            [k: string]: unknown;
        };
        column_types?: {
            [k: string]: unknown;
        };
        full_refresh?: boolean | null;
        unique_key?: string | string[] | null;
        on_schema_change?: string | null;
        grants?: {
            [k: string]: unknown;
        };
        packages?: string[];



        docs?: {
            show?: boolean;
            node_color?: string | null;
        };
        [k: string]: unknown;
    };
    tags?: string[];
    refs?: string[][];
    sources?: string[][];
    metrics?: string[][];



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    description?: string;
    columns?: {
        [k: string]: ColumnInfo;
    };
    meta?: {
        [k: string]: unknown;
    };



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    patch_path?: string | null;
    compiled_path?: string | null;
    build_path?: string | null;
    deferred?: boolean;
    unrendered_config?: {
        [k: string]: unknown;
    };
    created_at?: number;
    config_call_dict?: {
        [k: string]: unknown;
    };
}



export interface ParsedSingularTestNode {
    database?: string | null;
    schema: string;
    fqn: string[];
    unique_id: string;
    raw_code: string;
    language: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    resource_type: 'test';
    alias: string;
    checksum: FileHash;



    config?: {
        enabled?: boolean;
        alias?: string | null;
        schema?: string | null;
        database?: string | null;
        tags?: string[] | string;
        meta?: {
            [k: string]: unknown;
        };
        materialized?: string;
        severity?: string;
        store_failures?: boolean | null;
        where?: string | null;
        limit?: number | null;
        fail_calc?: string;
        warn_if?: string;
        error_if?: string;
        [k: string]: unknown;
    };
    tags?: string[];
    refs?: string[][];
    sources?: string[][];
    metrics?: string[][];



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    description?: string;
    columns?: {
        [k: string]: ColumnInfo;
    };
    meta?: {
        [k: string]: unknown;
    };



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    patch_path?: string | null;
    compiled_path?: string | null;
    build_path?: string | null;
    deferred?: boolean;
    unrendered_config?: {
        [k: string]: unknown;
    };
    created_at?: number;
    config_call_dict?: {
        [k: string]: unknown;
    };
}



export interface ParsedHookNode {
    database?: string | null;
    schema: string;
    fqn: string[];
    unique_id: string;
    raw_code: string;
    language: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    resource_type: 'operation';
    alias: string;
    checksum: FileHash;



    config?: {
        enabled?: boolean;
        alias?: string | null;
        schema?: string | null;
        database?: string | null;
        tags?: string[] | string;
        meta?: {
            [k: string]: unknown;
        };
        materialized?: string;
        incremental_strategy?: string | null;
        persist_docs?: {
            [k: string]: unknown;
        };
        'post-hook'?: Hook[];
        'pre-hook'?: Hook[];
        quoting?: {
            [k: string]: unknown;
        };
        column_types?: {
            [k: string]: unknown;
        };
        full_refresh?: boolean | null;
        unique_key?: string | string[] | null;
        on_schema_change?: string | null;
        grants?: {
            [k: string]: unknown;
        };
        packages?: string[];



        docs?: {
            show?: boolean;
            node_color?: string | null;
        };
        [k: string]: unknown;
    };
    tags?: string[];
    refs?: string[][];
    sources?: string[][];
    metrics?: string[][];



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    description?: string;
    columns?: {
        [k: string]: ColumnInfo;
    };
    meta?: {
        [k: string]: unknown;
    };



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    patch_path?: string | null;
    compiled_path?: string | null;
    build_path?: string | null;
    deferred?: boolean;
    unrendered_config?: {
        [k: string]: unknown;
    };
    created_at?: number;
    config_call_dict?: {
        [k: string]: unknown;
    };
    index?: number | null;
}



export interface ParsedModelNode {
    database?: string | null;
    schema: string;
    fqn: string[];
    unique_id: string;
    raw_code: string;
    language: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    resource_type: 'model';
    alias: string;
    checksum: FileHash;



    config?: {
        enabled?: boolean;
        alias?: string | null;
        schema?: string | null;
        database?: string | null;
        tags?: string[] | string;
        meta?: {
            [k: string]: unknown;
        };
        materialized?: string;
        incremental_strategy?: string | null;
        persist_docs?: {
            [k: string]: unknown;
        };
        'post-hook'?: Hook[];
        'pre-hook'?: Hook[];
        quoting?: {
            [k: string]: unknown;
        };
        column_types?: {
            [k: string]: unknown;
        };
        full_refresh?: boolean | null;
        unique_key?: string | string[] | null;
        on_schema_change?: string | null;
        grants?: {
            [k: string]: unknown;
        };
        packages?: string[];



        docs?: {
            show?: boolean;
            node_color?: string | null;
        };
        [k: string]: unknown;
    };
    tags?: string[];
    refs?: string[][];
    sources?: string[][];
    metrics?: string[][];



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    description?: string;
    columns?: {
        [k: string]: ColumnInfo;
    };
    meta?: {
        [k: string]: unknown;
    };



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    patch_path?: string | null;
    compiled_path?: string | null;
    build_path?: string | null;
    deferred?: boolean;
    unrendered_config?: {
        [k: string]: unknown;
    };
    created_at?: number;
    config_call_dict?: {
        [k: string]: unknown;
    };
}



export interface ParsedRPCNode {
    database?: string | null;
    schema: string;
    fqn: string[];
    unique_id: string;
    raw_code: string;
    language: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    resource_type: 'rpc';
    alias: string;
    checksum: FileHash;



    config?: {
        enabled?: boolean;
        alias?: string | null;
        schema?: string | null;
        database?: string | null;
        tags?: string[] | string;
        meta?: {
            [k: string]: unknown;
        };
        materialized?: string;
        incremental_strategy?: string | null;
        persist_docs?: {
            [k: string]: unknown;
        };
        'post-hook'?: Hook[];
        'pre-hook'?: Hook[];
        quoting?: {
            [k: string]: unknown;
        };
        column_types?: {
            [k: string]: unknown;
        };
        full_refresh?: boolean | null;
        unique_key?: string | string[] | null;
        on_schema_change?: string | null;
        grants?: {
            [k: string]: unknown;
        };
        packages?: string[];



        docs?: {
            show?: boolean;
            node_color?: string | null;
        };
        [k: string]: unknown;
    };
    tags?: string[];
    refs?: string[][];
    sources?: string[][];
    metrics?: string[][];



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    description?: string;
    columns?: {
        [k: string]: ColumnInfo;
    };
    meta?: {
        [k: string]: unknown;
    };



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    patch_path?: string | null;
    compiled_path?: string | null;
    build_path?: string | null;
    deferred?: boolean;
    unrendered_config?: {
        [k: string]: unknown;
    };
    created_at?: number;
    config_call_dict?: {
        [k: string]: unknown;
    };
}



export interface ParsedSqlNode {
    database?: string | null;
    schema: string;
    fqn: string[];
    unique_id: string;
    raw_code: string;
    language: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    resource_type: 'sql operation';
    alias: string;
    checksum: FileHash;



    config?: {
        enabled?: boolean;
        alias?: string | null;
        schema?: string | null;
        database?: string | null;
        tags?: string[] | string;
        meta?: {
            [k: string]: unknown;
        };
        materialized?: string;
        incremental_strategy?: string | null;
        persist_docs?: {
            [k: string]: unknown;
        };
        'post-hook'?: Hook[];
        'pre-hook'?: Hook[];
        quoting?: {
            [k: string]: unknown;
        };
        column_types?: {
            [k: string]: unknown;
        };
        full_refresh?: boolean | null;
        unique_key?: string | string[] | null;
        on_schema_change?: string | null;
        grants?: {
            [k: string]: unknown;
        };
        packages?: string[];



        docs?: {
            show?: boolean;
            node_color?: string | null;
        };
        [k: string]: unknown;
    };
    tags?: string[];
    refs?: string[][];
    sources?: string[][];
    metrics?: string[][];



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    description?: string;
    columns?: {
        [k: string]: ColumnInfo;
    };
    meta?: {
        [k: string]: unknown;
    };



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    patch_path?: string | null;
    compiled_path?: string | null;
    build_path?: string | null;
    deferred?: boolean;
    unrendered_config?: {
        [k: string]: unknown;
    };
    created_at?: number;
    config_call_dict?: {
        [k: string]: unknown;
    };
}



export interface ParsedGenericTestNode {
    test_metadata: TestMetadata;
    database?: string | null;
    schema: string;
    fqn: string[];
    unique_id: string;
    raw_code: string;
    language: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    resource_type: 'test';
    alias: string;
    checksum: FileHash;



    config?: {
        enabled?: boolean;
        alias?: string | null;
        schema?: string | null;
        database?: string | null;
        tags?: string[] | string;
        meta?: {
            [k: string]: unknown;
        };
        materialized?: string;
        severity?: string;
        store_failures?: boolean | null;
        where?: string | null;
        limit?: number | null;
        fail_calc?: string;
        warn_if?: string;
        error_if?: string;
        [k: string]: unknown;
    };
    tags?: string[];
    refs?: string[][];
    sources?: string[][];
    metrics?: string[][];



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    description?: string;
    columns?: {
        [k: string]: ColumnInfo;
    };
    meta?: {
        [k: string]: unknown;
    };



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    patch_path?: string | null;
    compiled_path?: string | null;
    build_path?: string | null;
    deferred?: boolean;
    unrendered_config?: {
        [k: string]: unknown;
    };
    created_at?: number;
    config_call_dict?: {
        [k: string]: unknown;
    };
    column_name?: string | null;
    file_key_name?: string | null;
}



export interface ParsedSeedNode {
    database?: string | null;
    schema: string;
    fqn: string[];
    unique_id: string;
    raw_code: string;
    language: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    resource_type: 'seed';
    alias: string;
    checksum: FileHash;



    config?: {
        enabled?: boolean;
        alias?: string | null;
        schema?: string | null;
        database?: string | null;
        tags?: string[] | string;
        meta?: {
            [k: string]: unknown;
        };
        materialized?: string;
        incremental_strategy?: string | null;
        persist_docs?: {
            [k: string]: unknown;
        };
        'post-hook'?: Hook[];
        'pre-hook'?: Hook[];
        quoting?: {
            [k: string]: unknown;
        };
        column_types?: {
            [k: string]: unknown;
        };
        full_refresh?: boolean | null;
        unique_key?: string | string[] | null;
        on_schema_change?: string | null;
        grants?: {
            [k: string]: unknown;
        };
        packages?: string[];



        docs?: {
            show?: boolean;
            node_color?: string | null;
        };
        quote_columns?: boolean | null;
        [k: string]: unknown;
    };
    tags?: string[];
    refs?: string[][];
    sources?: string[][];
    metrics?: string[][];



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    description?: string;
    columns?: {
        [k: string]: ColumnInfo;
    };
    meta?: {
        [k: string]: unknown;
    };



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    patch_path?: string | null;
    compiled_path?: string | null;
    build_path?: string | null;
    deferred?: boolean;
    unrendered_config?: {
        [k: string]: unknown;
    };
    created_at?: number;
    config_call_dict?: {
        [k: string]: unknown;
    };
}



export interface ParsedSnapshotNode {
    database?: string | null;
    schema: string;
    fqn: string[];
    unique_id: string;
    raw_code: string;
    language: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    resource_type: 'snapshot';
    alias: string;
    checksum: FileHash;
    config: SnapshotConfig;
    tags?: string[];
    refs?: string[][];
    sources?: string[][];
    metrics?: string[][];



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    description?: string;
    columns?: {
        [k: string]: ColumnInfo;
    };
    meta?: {
        [k: string]: unknown;
    };



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    patch_path?: string | null;
    compiled_path?: string | null;
    build_path?: string | null;
    deferred?: boolean;
    unrendered_config?: {
        [k: string]: unknown;
    };
    created_at?: number;
    config_call_dict?: {
        [k: string]: unknown;
    };
}



export interface SnapshotConfig {
    enabled?: boolean;
    alias?: string | null;
    schema?: string | null;
    database?: string | null;
    tags?: string[] | string;
    meta?: {
        [k: string]: unknown;
    };
    materialized?: string;
    incremental_strategy?: string | null;
    persist_docs?: {
        [k: string]: unknown;
    };
    'post-hook'?: Hook[];
    'pre-hook'?: Hook[];
    quoting?: {
        [k: string]: unknown;
    };
    column_types?: {
        [k: string]: unknown;
    };
    full_refresh?: boolean | null;
    unique_key?: string | null;
    on_schema_change?: string | null;
    grants?: {
        [k: string]: unknown;
    };
    packages?: string[];



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    strategy?: string | null;
    target_schema?: string | null;
    target_database?: string | null;
    updated_at?: string | null;
    check_cols?: string | string[] | null;
    [k: string]: unknown;
}



export interface ParsedSourceDefinition {
    fqn: string[];
    database?: string | null;
    schema: string;
    unique_id: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    source_name: string;
    source_description: string;
    loader: string;
    identifier: string;
    resource_type: 'source';



    quoting?: {
        database?: boolean | null;
        schema?: boolean | null;
        identifier?: boolean | null;
        column?: boolean | null;
    };
    loaded_at_field?: string | null;
    freshness?: FreshnessThreshold | null;
    external?: ExternalTable | null;
    description?: string;
    columns?: {
        [k: string]: ColumnInfo;
    };
    meta?: {
        [k: string]: unknown;
    };
    source_meta?: {
        [k: string]: unknown;
    };
    tags?: string[];



    config?: {
        enabled?: boolean;
        [k: string]: unknown;
    };
    patch_path?: string | null;
    unrendered_config?: {
        [k: string]: unknown;
    };
    relation_name?: string | null;
    created_at?: number;
}



export interface FreshnessThreshold {
    warn_after?: Time | null;
    error_after?: Time | null;
    filter?: string | null;
}



export interface Time {
    count?: number | null;
    period?: ('minute' | 'hour' | 'day') | null;
}



export interface ExternalTable {
    location?: string | null;
    file_format?: string | null;
    row_format?: string | null;
    tbl_properties?: string | null;
    partitions?: ExternalPartition[] | null;
    [k: string]: unknown;
}



export interface ExternalPartition {
    name?: string;
    description?: string;
    data_type?: string;
    meta?: {
        [k: string]: unknown;
    };
    [k: string]: unknown;
}



export interface ParsedMacro {
    unique_id: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    macro_sql: string;
    resource_type: 'macro';
    tags?: string[];



    depends_on?: {
        macros?: string[];
    };
    description?: string;
    meta?: {
        [k: string]: unknown;
    };



    docs?: {
        show?: boolean;
        node_color?: string | null;
    };
    patch_path?: string | null;
    arguments?: MacroArgument[];
    created_at?: number;
    supported_languages?: ('python' | 'sql')[] | null;
}



export interface MacroArgument {
    name: string;
    type?: string | null;
    description?: string;
}



export interface ParsedDocumentation {
    unique_id: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    block_contents: string;
}



export interface ParsedExposure {
    fqn: string[];
    unique_id: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    type: 'dashboard' | 'notebook' | 'analysis' | 'ml' | 'application';
    owner: ExposureOwner;
    resource_type?:
        | 'model'
        | 'analysis'
        | 'test'
        | 'snapshot'
        | 'operation'
        | 'seed'
        | 'rpc'
        | 'sql operation'
        | 'docs block'
        | 'source'
        | 'macro'
        | 'exposure'
        | 'metric';
    description?: string;
    label?: string | null;
    maturity?: ('low' | 'medium' | 'high') | null;
    meta?: {
        [k: string]: unknown;
    };
    tags?: string[];



    config?: {
        enabled?: boolean;
        [k: string]: unknown;
    };
    unrendered_config?: {
        [k: string]: unknown;
    };
    url?: string | null;



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    refs?: string[][];
    sources?: string[][];
    created_at?: number;
}



export interface ExposureOwner {
    email: string;
    name?: string | null;
}



export interface ParsedMetric {
    fqn: string[];
    unique_id: string;
    package_name: string;
    path: string;
    original_file_path: string;
    name: string;
    description: string;
    label: string;
    calculation_method: string;
    expression: string;
    timestamp: string;
    filters: MetricFilter[];
    time_grains: string[];
    dimensions: string[];
    window?: MetricTime | null;
    model?: string | null;
    model_unique_id?: string | null;
    resource_type?:
        | 'model'
        | 'analysis'
        | 'test'
        | 'snapshot'
        | 'operation'
        | 'seed'
        | 'rpc'
        | 'sql operation'
        | 'docs block'
        | 'source'
        | 'macro'
        | 'exposure'
        | 'metric';
    meta?: {
        [k: string]: unknown;
    };
    tags?: string[];



    config?: {
        enabled?: boolean;
        [k: string]: unknown;
    };
    unrendered_config?: {
        [k: string]: unknown;
    };
    sources?: string[][];



    depends_on?: {
        macros?: string[];
        nodes?: string[];
    };
    refs?: string[][];
    metrics?: string[][];
    created_at?: number;
}



export interface MetricFilter {
    field: string;
    operator: string;
    value: string;
}



export interface MetricTime {
    count?: number | null;
    period?: ('day' | 'week' | 'month' | 'year') | null;
}
