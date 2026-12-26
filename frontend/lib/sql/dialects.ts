import { MSSQL, MySQL, PLSQL, PostgreSQL, SQLDialect } from "@codemirror/lang-sql";
import { lexicalOptions, type SqlDialect } from "./source";
import { referenceFunctionNames } from "./function-reference";



const HIVE_KEYWORDS =
  "lateral view explode posexplode inline distribute cluster sort bucket bucketed tablesample stored " +
  "location partitioned external msck repair analyze compute stats overwrite directory rlike regexp " +
  "semi anti unique uniquejoin transform reduce map reduce cube rollup grouping sets window qualify";




const HIVE_FUNCTIONS =
  "get_json_object json_tuple parse_url regexp_extract regexp_replace split concat_ws collect_list " +
  "collect_set explode posexplode nvl coalesce from_unixtime unix_timestamp to_date date_add " +
  "date_sub datediff trunc add_months last_day substr substring instr lpad rpad trim size " +
  "named_struct row_number rank dense_rank lag lead ntile percentile percentile_approx hash md5 sha2";
const IMPALA_KEYWORDS =
  "straight_join shuffle noshuffle refresh invalidate metadata compute stats incremental";

const IMPALA_FUNCTIONS =
  "get_json_object regexp_extract regexp_replace concat_ws group_concat nvl ifnull isnull " +
  "zeroifnull nullifzero from_unixtime unix_timestamp to_date date_add date_sub datediff trunc " +
  "date_trunc date_part add_months months_between last_day substr substring instr lpad rpad " +
  "length ltrim rtrim ceil ceiling now appx_median ndv fnv_hash murmur_hash";
const MYSQL_FUNCTIONS =
  "ceil ceiling length substr substring now ifnull isnull curdate curtime date_format str_to_date group_concat concat_ws unix_timestamp " +
  "from_unixtime datediff date_add date_sub timestampdiff json_extract json_unquote find_in_set " +
  "substring_index locate char_length lpad rpad regexp_replace regexp_substr regexp_like " +
  "last_day dayofweek week weekofyear greatest least rand md5 sha2";
const POSTGRES_FUNCTIONS =
  "ceil ceiling length substr substring now date_trunc date_part to_char to_date to_timestamp to_number string_agg array_agg " +
  "generate_series regexp_replace regexp_matches split_part age jsonb_extract_path_text " +
  "json_extract_path_text jsonb_build_object json_build_object unnest array_length string_to_array " +
  "array_to_string make_date initcap lpad rpad strpos btrim greatest least random md5";
const DUCKDB_FUNCTIONS =
  "ceil ceiling length substr substring now date_trunc date_part strftime strptime " +
  "string_agg array_agg list list_aggregate unnest array_length string_split " +
  "regexp_extract regexp_replace json_extract json_extract_string json_object ifnull " +
  "greatest least random md5 lpad rpad";
const ANALYTICAL_MYSQL_FUNCTIONS =
  "ceil ceiling length substr substring now ifnull group_concat concat_ws date_format " +
  "unix_timestamp from_unixtime datediff date_add date_sub date_trunc json_extract " +
  "array_agg bitmap_union to_bitmap hll_union approx_count_distinct";
const ORACLE_FUNCTIONS =
  "ceil length substr nvl nvl2 decode to_char to_date to_number to_timestamp add_months " +
  "months_between trunc instr listagg regexp_substr regexp_replace regexp_instr regexp_like " +
  "last_day next_day lpad rpad ltrim rtrim initcap greatest least sys_guid";
const CLICKHOUSE_KEYWORDS =
  "prewhere final sample array join global settings format limit by with totals engine attach detach " +
  "optimize materialized codec ttl";

const CLICKHOUSE_FUNCTIONS =
  "ceil ceiling length substr substring now date_trunc arrayJoin groupArray groupUniqArray uniq uniqExact uniqCombined quantile quantiles toDate " +
  "toDateTime toString toInt32 toInt64 toFloat64 toDecimal32 formatDateTime toDateTime64 arrayMap " +
  "arrayFilter arraySum arrayElement has indexOf splitByChar multiIf ifNull nullIf";
const COMMON_FUNCTIONS =
  "count sum avg min max abs round floor coalesce nullif concat lower upper " +
  "trim replace row_number rank dense_rank lag lead first_value last_value";

const merge = (a: string | undefined, b: string) => `${a ?? ""} ${b}`.trim();


const uniqueWords = (value: string) => {
  const seen = new Set<string>();
  return value.split(/\s+/).filter((w) => {
    const key = w.toLowerCase();
    if (!w || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};



const FUNCTIONS = new WeakMap<SQLDialect, string[]>();

function define(
  base: SQLDialect,
  extra: { keywords?: string; functions?: string },
  overrides = {},
) {

  const functions = uniqueWords(`${extra.functions ?? ""} ${COMMON_FUNCTIONS}`);
  const dialect = SQLDialect.define({
    ...base.spec,
    keywords: merge(base.spec.keywords, extra.keywords ?? ""),
    builtin: functions.join(" ").toLowerCase(),
    ...overrides,
  });
  FUNCTIONS.set(dialect, functions);
  return dialect;
}



const warehouse = {
  identifierQuotes: "`",
  hashComments: false,
  ...lexicalOptions("hive"),
};

const DIALECTS: Record<SqlDialect, SQLDialect> = {
  duckdb: define(PostgreSQL, { functions: DUCKDB_FUNCTIONS }, lexicalOptions("duckdb")),
  postgresql: define(PostgreSQL, { functions: POSTGRES_FUNCTIONS }, lexicalOptions("postgresql")),
  mysql: define(MySQL, { functions: MYSQL_FUNCTIONS }, lexicalOptions("mysql")),
  doris: define(
    MySQL,
    { functions: `${ANALYTICAL_MYSQL_FUNCTIONS} ${referenceFunctionNames("doris").join(" ")}` },
    lexicalOptions("doris"),
  ),
  starrocks: define(MySQL, { functions: ANALYTICAL_MYSQL_FUNCTIONS }, lexicalOptions("starrocks")),
  hive: define(
    MySQL,
    { keywords: HIVE_KEYWORDS, functions: `${HIVE_FUNCTIONS} length ceil ceiling` },
    warehouse,
  ),
  spark: define(
    MySQL,
    {
      keywords: HIVE_KEYWORDS,
      functions: `${HIVE_FUNCTIONS} length ceil ceiling date_trunc date_part`,
    },
    warehouse,
  ),
  impala: define(
    MySQL,
    {
      keywords: IMPALA_KEYWORDS,
      functions: `${IMPALA_FUNCTIONS} ${referenceFunctionNames("impala").join(" ")}`,
    },
    warehouse,
  ),
  clickhouse: define(
    PostgreSQL,
    { keywords: CLICKHOUSE_KEYWORDS, functions: CLICKHOUSE_FUNCTIONS },
    { identifierQuotes: '`"' },
  ),
  oracle: define(PLSQL, { functions: ORACLE_FUNCTIONS }),
  sqlserver: define(
    MSSQL,
    {
      functions: MSSQL.spec.builtin
        ?.split(/\s+/)
        .filter(
          (name) =>
            !["cast", "extract", "current_date", "current_timestamp"].includes(name.toLowerCase()),
        )
        .join(" "),
    },
    lexicalOptions("sqlserver"),
  ),
};


export const cmDialect = (dialect: SqlDialect): SQLDialect => DIALECTS[dialect];

const words = (value: string | undefined) => [
  ...new Set((value ?? "").toLowerCase().split(/\s+/).filter(Boolean)),
];

export const keywordsOf = (dialect: SqlDialect): string[] => words(DIALECTS[dialect].spec.keywords);

export const functionsOf = (dialect: SqlDialect): string[] => [
  ...(FUNCTIONS.get(DIALECTS[dialect]) ?? []),
];
