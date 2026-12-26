import type { SqlDialect } from "./source";

export type FunctionDetail = {
  syntax: string;
  usage: { zh: string; en: string };
  example: string;
};

const detail = (syntax: string, zh: string, en: string, example: string): FunctionDetail => ({
  syntax,
  usage: { zh, en },
  example,
});




const COMMON: Record<string, FunctionDetail> = {
  count: detail(
    "count(*) / count([DISTINCT] expression)",
    "统计行数；传入表达式时忽略 NULL，DISTINCT 去重。",
    "Count rows, or non-NULL expression values; DISTINCT removes duplicates.",
    "SELECT count(*) FROM orders;",
  ),
  sum: detail(
    "sum([DISTINCT] expression)",
    "对非 NULL 数值求和；可结合 GROUP BY 分组。",
    "Sum non-NULL numeric values, optionally per GROUP BY group.",
    "SELECT sum(amount) FROM orders;",
  ),
  avg: detail(
    "avg([DISTINCT] expression)",
    "计算非 NULL 数值的平均值。",
    "Average the non-NULL numeric values.",
    "SELECT avg(amount) FROM orders;",
  ),
  min: detail(
    "min(expression)",
    "返回分组中最小的非 NULL 值。",
    "Return the smallest non-NULL value in a group.",
    "SELECT min(amount) FROM orders;",
  ),
  max: detail(
    "max(expression)",
    "返回分组中最大的非 NULL 值。",
    "Return the largest non-NULL value in a group.",
    "SELECT max(amount) FROM orders;",
  ),
  abs: detail(
    "abs(number)",
    "返回数值的绝对值。",
    "Return the absolute value of a number.",
    "SELECT abs(-12);",
  ),
  round: detail(
    "round(number [, decimals])",
    "按指定小数位四舍五入；省略小数位时取整数。",
    "Round to the requested decimal places; omit decimals to round to an integer.",
    "SELECT round(12.345, 2);",
  ),
  floor: detail(
    "floor(number)",
    "向下取整，返回不大于输入的最大整数。",
    "Return the largest integer not greater than the input.",
    "SELECT floor(12.9);",
  ),
  coalesce: detail(
    "coalesce(value1, value2, ...)",
    "从左到右返回第一个非 NULL 值，参数需类型兼容。",
    "Return the first non-NULL value; arguments must have compatible types.",
    "SELECT coalesce(NULL, 'unknown');",
  ),
  nullif: detail(
    "nullif(value1, value2)",
    "两值相等时返回 NULL，否则返回第一个值。",
    "Return NULL when the values are equal, otherwise return the first value.",
    "SELECT nullif(0, 0);",
  ),
  concat: detail(
    "concat(string1, string2, ...)",
    "连接多个字符串；NULL 的处理规则由当前引擎决定。",
    "Join strings; NULL handling depends on the selected engine.",
    "SELECT concat('shu', 'zi');",
  ),
  lower: detail(
    "lower(string)",
    "将字符串中的字母转换为小写。",
    "Convert letters in a string to lowercase.",
    "SELECT lower('SQL');",
  ),
  upper: detail(
    "upper(string)",
    "将字符串中的字母转换为大写。",
    "Convert letters in a string to uppercase.",
    "SELECT upper('sql');",
  ),
  trim: detail(
    "trim(string)",
    "删除字符串两端的空格。",
    "Remove spaces from both ends of a string.",
    "SELECT trim(' SQL ');",
  ),
  replace: detail(
    "replace(string, search, replacement)",
    "将字符串中的匹配子串替换为指定文本。",
    "Replace occurrences of the search substring with replacement text.",
    "SELECT replace('a-b', '-', '_');",
  ),
  row_number: detail(
    "row_number() OVER ([PARTITION BY expression] ORDER BY expression)",
    "在窗口分区内按排序逐行编号，从 1 开始。",
    "Number rows from 1 within each ordered window partition.",
    "SELECT row_number() OVER (ORDER BY order_id) FROM orders;",
  ),
  rank: detail(
    "rank() OVER ([PARTITION BY expression] ORDER BY expression)",
    "按窗口排序排名，并列值名次相同，后续名次有间隔。",
    "Rank rows within an ordered window; ties share a rank and leave gaps.",
    "SELECT rank() OVER (ORDER BY amount DESC) FROM orders;",
  ),
  dense_rank: detail(
    "dense_rank() OVER ([PARTITION BY expression] ORDER BY expression)",
    "按窗口排序排名，并列值名次相同，后续名次连续。",
    "Rank ordered rows; ties share a rank without gaps.",
    "SELECT dense_rank() OVER (ORDER BY amount DESC) FROM orders;",
  ),
  lag: detail(
    "lag(expression [, offset [, default]]) OVER ([PARTITION BY expression] ORDER BY expression)",
    "读取窗口中前 offset 行的值，默认偏移 1；越界时用 default。",
    "Read the value offset rows before the current row; offset defaults to 1.",
    "SELECT lag(amount, 1, 0) OVER (ORDER BY order_id) FROM orders;",
  ),
  lead: detail(
    "lead(expression [, offset [, default]]) OVER ([PARTITION BY expression] ORDER BY expression)",
    "读取窗口中后 offset 行的值，默认偏移 1；越界时用 default。",
    "Read the value offset rows after the current row; offset defaults to 1.",
    "SELECT lead(amount, 1, 0) OVER (ORDER BY order_id) FROM orders;",
  ),
  first_value: detail(
    "first_value(expression) OVER ([PARTITION BY expression] ORDER BY expression [window_frame])",
    "返回窗口帧中的第一个值；结果受排序与窗口帧影响。",
    "Return the first value in the window frame, respecting its order and bounds.",
    "SELECT first_value(amount) OVER (ORDER BY order_id ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING) FROM orders;",
  ),
  last_value: detail(
    "last_value(expression) OVER ([PARTITION BY expression] ORDER BY expression [window_frame])",
    "返回窗口帧最后一个值；取整个分区末值时显式指定完整窗口帧。",
    "Return the last value in the frame; use a full frame for the partition's final value.",
    "SELECT last_value(amount) OVER (ORDER BY order_id ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING) FROM orders;",
  ),
};


const SHARED: Record<string, FunctionDetail> = {
  ceil: detail(
    "ceil(number)",
    "向上取整。",
    "Round up to the smallest integer not less than the input.",
    "SELECT ceil(12.1);",
  ),
  ceiling: detail(
    "ceiling(number)",
    "ceil 的别名，向上取整。",
    "Alias of ceil: round up to an integer.",
    "SELECT ceiling(12.1);",
  ),
  length: detail(
    "length(string)",
    "返回字符串的字节长度；多字节字符不等于一个字节。",
    "Return string length in bytes, which can differ from character count.",
    "SELECT length('SQL');",
  ),
  substr: detail(
    "substr(string, position [, length])",
    "从指定位置截取子串；位置从 1 开始，负数从末尾计算。",
    "Extract a substring; positions start at 1, with negative positions counting from the end.",
    "SELECT substr('abcdef', 2, 3);",
  ),
  substring: detail(
    "substring(string, position [, length])",
    "substr 的别名，按起始位置和长度截取子串。",
    "Alias of substr: extract characters from a starting position.",
    "SELECT substring('abcdef', 2, 3);",
  ),
  lpad: detail(
    "lpad(string, length, pad)",
    "在左侧填充 pad 到指定长度，输入过长时截断。",
    "Pad on the left to the requested length, truncating longer input.",
    "SELECT lpad('42', 5, '0');",
  ),
  rpad: detail(
    "rpad(string, length, pad)",
    "在右侧填充 pad 到指定长度，输入过长时截断。",
    "Pad on the right to the requested length, truncating longer input.",
    "SELECT rpad('SQL', 5, '.');",
  ),
  ltrim: detail(
    "ltrim(string)",
    "删除字符串左侧的空格。",
    "Remove leading spaces.",
    "SELECT ltrim(' SQL');",
  ),
  rtrim: detail(
    "rtrim(string)",
    "删除字符串右侧的空格。",
    "Remove trailing spaces.",
    "SELECT rtrim('SQL ');",
  ),
  instr: detail(
    "instr(string, substring)",
    "返回子串首次出现的位置，从 1 开始；不存在时返回 0。",
    "Return the first substring position starting at 1, or 0 if absent.",
    "SELECT instr('abcdef', 'cd');",
  ),
  locate: detail(
    "locate(substring, string [, position])",
    "查找子串，可指定起始位置；参数顺序与 instr 不同。",
    "Find a substring from an optional starting position; argument order differs from instr.",
    "SELECT locate('cd', 'abcdef');",
  ),
  concat_ws: detail(
    "concat_ws(separator, string1, string2, ...)",
    "使用第一个参数作为分隔符连接后续字符串。",
    "Join strings using the first argument as the separator.",
    "SELECT concat_ws('-', '2026', '10', '14');",
  ),
  regexp_extract: detail(
    "regexp_extract(string, pattern, index)",
    "提取正则表达式的第 index 个捕获组；0 表示整个匹配。",
    "Extract capture group index from a regular expression; 0 selects the entire match.",
    "SELECT regexp_extract('order-42', '([0-9]+)', 1);",
  ),
  regexp_replace: detail(
    "regexp_replace(string, pattern, replacement)",
    "用正则表达式匹配并替换文本。",
    "Replace text matched by a regular expression.",
    "SELECT regexp_replace('a1b2', '[0-9]', '_');",
  ),

  split_part: detail(
    "split_part(string, delimiter, part)",
    "按分隔符拆分并取指定片段，片段编号从 1 开始。",
    "Split by a delimiter and select a field numbered from 1.",
    "SELECT split_part('a,b,c', ',', 2);",
  ),
  reverse: detail("reverse(string)", "反转字符串。", "Reverse a string.", "SELECT reverse('SQL');"),
  repeat: detail(
    "repeat(string, count)",
    "将字符串重复指定次数。",
    "Repeat a string the requested number of times.",
    "SELECT repeat('ab', 3);",
  ),
  ascii: detail(
    "ascii(string)",
    "返回首个字符的 ASCII 码。",
    "Return the ASCII code of the first character.",
    "SELECT ascii('A');",
  ),
  find_in_set: detail(
    "find_in_set(string, comma_separated_list)",
    "查找逗号分隔列表中的项，返回从 1 开始的位置；未找到为 0。",
    "Return a string's position in a comma-separated list, starting at 1; 0 means absent.",
    "SELECT find_in_set('b', 'a,b,c');",
  ),
  greatest: detail(
    "greatest(value1, value2, ...)",
    "返回多个可比较参数中的最大值。",
    "Return the largest of the comparable arguments.",
    "SELECT greatest(3, 7, 2);",
  ),
  least: detail(
    "least(value1, value2, ...)",
    "返回多个可比较参数中的最小值。",
    "Return the smallest of the comparable arguments.",
    "SELECT least(3, 7, 2);",
  ),
  pow: detail(
    "pow(base, exponent)",
    "返回底数的指定次幂。",
    "Raise a base to the requested power.",
    "SELECT pow(2, 3);",
  ),
  power: detail(
    "power(base, exponent)",
    "pow 的别名，计算幂。",
    "Alias of pow: raise a base to a power.",
    "SELECT power(2, 3);",
  ),
  sqrt: detail(
    "sqrt(number)",
    "返回非负数的平方根。",
    "Return the square root of a nonnegative number.",
    "SELECT sqrt(9);",
  ),
  ln: detail(
    "ln(number)",
    "计算正数的自然对数。",
    "Return the natural logarithm of a positive number.",
    "SELECT ln(2);",
  ),
  log10: detail(
    "log10(number)",
    "计算正数以 10 为底的对数。",
    "Return the base-10 logarithm of a positive number.",
    "SELECT log10(100);",
  ),
  exp: detail(
    "exp(number)",
    "计算 e 的指定次幂。",
    "Return e raised to the supplied power.",
    "SELECT exp(1);",
  ),
  sign: detail(
    "sign(number)",
    "按数值符号返回 -1、0 或 1。",
    "Return -1, 0, or 1 according to the input's sign.",
    "SELECT sign(-5);",
  ),
  mod: detail(
    "mod(dividend, divisor)",
    "计算除法余数；除数应为非零。",
    "Return the remainder of division; use a nonzero divisor.",
    "SELECT mod(10, 3);",
  ),
  pmod: detail(
    "pmod(dividend, divisor)",
    "计算非负的模，适合将负数归入循环范围。",
    "Return a positive modulo, useful for wrapping negative values.",
    "SELECT pmod(-10, 3);",
  ),
  rand: detail(
    "rand([seed])",
    "生成 [0, 1) 范围随机数，可指定整数种子。",
    "Generate a random value in [0, 1), optionally with an integer seed.",
    "SELECT rand();",
  ),
  year: detail(
    "year(datetime)",
    "提取日期中的年份。",
    "Extract the year from a date or timestamp.",
    "SELECT year('2026-10-14');",
  ),
  month: detail(
    "month(datetime)",
    "提取月份，范围 1–12。",
    "Extract the month, from 1 to 12.",
    "SELECT month('2026-10-14');",
  ),
  day: detail(
    "day(datetime)",
    "提取月内日期，范围 1–31。",
    "Extract the day of the month, from 1 to 31.",
    "SELECT day('2026-10-14');",
  ),
  dayofmonth: detail(
    "dayofmonth(datetime)",
    "提取月内日期，day 的别名。",
    "Extract the day of the month; an alias of day.",
    "SELECT dayofmonth('2026-10-14');",
  ),
  dayofweek: detail(
    "dayofweek(datetime)",
    "提取周内日期，星期日为 1，星期六为 7。",
    "Extract the weekday, with Sunday = 1 and Saturday = 7.",
    "SELECT dayofweek('2026-10-14');",
  ),
  dayofyear: detail(
    "dayofyear(datetime)",
    "提取年内的第几天。",
    "Extract the day number within the year.",
    "SELECT dayofyear('2026-10-14');",
  ),
  quarter: detail(
    "quarter(datetime)",
    "提取季度，范围 1–4。",
    "Extract the quarter, from 1 to 4.",
    "SELECT quarter('2026-10-14');",
  ),
  hour: detail(
    "hour(datetime)",
    "提取小时，范围 0–23。",
    "Extract the hour, from 0 to 23.",
    "SELECT hour('2026-10-14 09:30:00');",
  ),
  minute: detail(
    "minute(datetime)",
    "提取分钟，范围 0–59。",
    "Extract the minute, from 0 to 59.",
    "SELECT minute('2026-10-14 09:30:00');",
  ),
  second: detail(
    "second(datetime)",
    "提取秒，范围 0–59。",
    "Extract the second, from 0 to 59.",
    "SELECT second('2026-10-14 09:30:45');",
  ),
  weekofyear: detail(
    "weekofyear(datetime)",
    "按 ISO 周规则返回年内周数。",
    "Return the week of the year using ISO week rules.",
    "SELECT weekofyear('2026-10-14');",
  ),
  datediff: detail(
    "datediff(end_date, start_date)",
    "返回两个日期之间的天数，忽略时间部分。",
    "Return the difference in days, ignoring time-of-day components.",
    "SELECT datediff('2026-10-14', '2026-10-01');",
  ),
  last_day: detail(
    "last_day(datetime)",
    "返回输入日期所在月份的最后一天。",
    "Return the last day of the input's month.",
    "SELECT last_day('2026-02-10');",
  ),
  now: detail(
    "now()",
    "返回当前日期和时间，受引擎时区设置影响。",
    "Return the current date and time using the engine's timezone settings.",
    "SELECT now();",
  ),
  ifnull: detail(
    "ifnull(value, fallback)",
    "输入为 NULL 时返回替代值，否则返回输入。",
    "Return the fallback when the value is NULL, otherwise return the value.",
    "SELECT ifnull(NULL, 'unknown');",
  ),

  ntile: detail(
    "ntile(bucket_count) OVER ([PARTITION BY expression] ORDER BY expression)",
    "把有序窗口中的行尽可能均匀地分入指定数量的桶。",
    "Divide ordered rows into the requested number of buckets as evenly as possible.",
    "SELECT ntile(4) OVER (ORDER BY amount) FROM orders;",
  ),
  percent_rank: detail(
    "percent_rank() OVER ([PARTITION BY expression] ORDER BY expression)",
    "计算相对名次：(rank - 1) / (分区行数 - 1)。",
    "Return relative rank: (rank - 1) / (partition row count - 1).",
    "SELECT percent_rank() OVER (ORDER BY amount) FROM orders;",
  ),
  cume_dist: detail(
    "cume_dist() OVER ([PARTITION BY expression] ORDER BY expression)",
    "返回小于或等于当前排序值的行占分区的比例。",
    "Return the fraction of partition rows at or below the current ordering value.",
    "SELECT cume_dist() OVER (ORDER BY amount) FROM orders;",
  ),
  stddev_pop: detail(
    "stddev_pop(expression)",
    "计算非 NULL 数值的总体标准差。",
    "Compute population standard deviation of non-NULL numeric values.",
    "SELECT stddev_pop(amount) FROM orders;",
  ),
  stddev_samp: detail(
    "stddev_samp(expression)",
    "计算非 NULL 数值的样本标准差。",
    "Compute sample standard deviation of non-NULL numeric values.",
    "SELECT stddev_samp(amount) FROM orders;",
  ),
  var_pop: detail(
    "var_pop(expression)",
    "计算非 NULL 数值的总体方差。",
    "Compute population variance of non-NULL numeric values.",
    "SELECT var_pop(amount) FROM orders;",
  ),
  var_samp: detail(
    "var_samp(expression)",
    "计算非 NULL 数值的样本方差。",
    "Compute sample variance of non-NULL numeric values.",
    "SELECT var_samp(amount) FROM orders;",
  ),
};

const IMPALA: Record<string, FunctionDetail> = {
  ...SHARED,
  regexp_like: detail(
    "regexp_like(string, pattern)",
    "判断字符串是否包含正则表达式的匹配。",
    "Test whether a string matches a regular expression.",
    "SELECT regexp_like('order-42', '[0-9]+');",
  ),
  nullifzero: detail(
    "nullifzero(number)",
    "数值为 0 时返回 NULL，否则返回原数值。",
    "Return NULL for zero, otherwise return the input number.",
    "SELECT nullifzero(0);",
  ),
  zeroifnull: detail(
    "zeroifnull(number)",
    "输入为 NULL 时返回 0，否则返回原数值。",
    "Return zero for NULL, otherwise return the input number.",
    "SELECT zeroifnull(NULL);",
  ),
  group_concat: detail(
    "group_concat([DISTINCT | ALL] string [, separator])",
    "把组内字符串连接为一个字符串，可指定分隔符；默认使用逗号加空格。不提供组内 ORDER BY，结果顺序不保证。",
    "Concatenate strings in a group with an optional separator (default: comma and space). No in-function ORDER BY; output order is not guaranteed.",
    "SELECT group_concat(name, ', ') FROM customers;",
  ),
  get_json_object: detail(
    "get_json_object(json_string, path)",
    "按 JSONPath 提取 JSON 内容；输入或路径无效时返回 NULL。",
    "Extract JSON content at a JSONPath; invalid JSON or paths return NULL.",
    "SELECT get_json_object('{\"name\":\"Ada\"}', '$.name');",
  ),
  nvl: detail(
    "nvl(value, fallback)",
    "输入为 NULL 时使用替代值；是 ifnull 的别名。",
    "Alias of ifnull: replace NULL with a fallback value.",
    "SELECT nvl(NULL, 'unknown');",
  ),
  nvl2: detail(
    "nvl2(value, if_not_null, if_null)",
    "根据输入是否为 NULL 选择第二或第三个参数。",
    "Choose the second or third argument according to whether the value is NULL.",
    "SELECT nvl2('Ada', 'known', 'unknown');",
  ),
  isnull: detail(
    "isnull(value, fallback)",
    "Impala 中是两参数的空值替换函数，不是 MySQL 的单参数判空函数。",
    "In Impala this is a two-argument NULL replacement, unlike MySQL's one-argument NULL test.",
    "SELECT isnull(NULL, 0);",
  ),
  nullvalue: detail(
    "nullvalue(expression)",
    "判断表达式是否为 NULL，返回布尔值。",
    "Return whether the expression is NULL.",
    "SELECT nullvalue(NULL);",
  ),
  nonnullvalue: detail(
    "nonnullvalue(expression)",
    "判断表达式是否非 NULL，返回布尔值。",
    "Return whether the expression is non-NULL.",
    "SELECT nonnullvalue(1);",
  ),
  from_unixtime: detail(
    "from_unixtime(seconds [, format])",
    "将 Unix 秒转换为格式化时间字符串；格式使用 yyyy-MM-dd 等 Impala 模式，时区由服务配置决定。",
    "Format Unix seconds using Impala patterns such as yyyy-MM-dd; timezone behavior follows server configuration.",
    "SELECT from_unixtime(0, 'yyyy-MM-dd HH:mm:ss');",
  ),
  unix_timestamp: detail(
    "unix_timestamp([timestamp]) / unix_timestamp(string [, format])",
    "把时间转换为 Unix 秒；字符串格式使用 yyyy-MM-dd 等模式，无参数返回当前 Unix 秒。",
    "Convert a timestamp or patterned string to Unix seconds; omit arguments for the current Unix time.",
    "SELECT unix_timestamp('2026-10-14', 'yyyy-MM-dd');",
  ),
  to_date: detail(
    "to_date(timestamp)",
    "提取 timestamp 的日期部分，返回 yyyy-MM-dd 字符串。",
    "Extract the date part of a timestamp as a yyyy-MM-dd string.",
    "SELECT to_date(CAST('2026-10-14 09:30:00' AS TIMESTAMP));",
  ),
  date_add: detail(
    "date_add(timestamp, days) / date_add(timestamp, INTERVAL quantity unit)",
    "向时间戳增加天数或 INTERVAL；不是 MySQL 的强制 INTERVAL 写法。",
    "Add a number of days or an INTERVAL to a timestamp.",
    "SELECT date_add(CAST('2026-10-14' AS TIMESTAMP), 7);",
  ),
  date_sub: detail(
    "date_sub(timestamp, days) / date_sub(timestamp, INTERVAL quantity unit)",
    "从时间戳减去天数或 INTERVAL。",
    "Subtract a number of days or an INTERVAL from a timestamp.",
    "SELECT date_sub(CAST('2026-10-14' AS TIMESTAMP), 7);",
  ),
  date_trunc: detail(
    "date_trunc(unit, timestamp)",
    "按单位截断时间戳，例如 MONTH；单位参数在前，时间戳在后。",
    "Truncate a timestamp to a unit such as MONTH; the unit is the first argument.",
    "SELECT date_trunc('MONTH', CAST('2026-10-14 09:30:00' AS TIMESTAMP));",
  ),
  date_part: detail(
    "date_part(unit, timestamp)",
    "提取指定时间字段，例如 YEAR；单位参数在前。",
    "Extract a timestamp field such as YEAR, with the unit first.",
    "SELECT date_part('YEAR', CAST('2026-10-14' AS TIMESTAMP));",
  ),
  trunc: detail(
    "trunc(timestamp, unit) / trunc(number [, decimals])",
    "时间截断使用 YYYY、MM、DD 等单位；也可截断数值小数位。时间参数顺序与 date_trunc 不同。",
    "Truncate dates with units such as YYYY, MM, or DD, or truncate numeric decimals; date arguments differ from date_trunc.",
    "SELECT trunc(CAST('2026-10-14' AS TIMESTAMP), 'MM');",
  ),
  add_months: detail(
    "add_months(timestamp, months)",
    "向时间戳增加月份；目标月不存在的日期调整为该月末日。",
    "Add months to a timestamp, adjusting nonexistent month days to the month's last day.",
    "SELECT add_months(CAST('2026-01-31' AS TIMESTAMP), 1);",
  ),
  months_between: detail(
    "months_between(newer_timestamp, older_timestamp)",
    "计算月份差，可能包含按 31 天月份计算的小数部分。",
    "Return the month difference, with fractional months based on a 31-day month.",
    "SELECT months_between(CAST('2026-10-14' AS TIMESTAMP), CAST('2026-09-14' AS TIMESTAMP));",
  ),
  from_timestamp: detail(
    "from_timestamp(timestamp, format)",
    "用 yyyy-MM-dd 等 Impala 时间模式格式化时间戳。",
    "Format a timestamp with Impala patterns such as yyyy-MM-dd.",
    "SELECT from_timestamp(CAST('2026-10-14' AS TIMESTAMP), 'yyyy-MM-dd');",
  ),
  to_timestamp: detail(
    "to_timestamp(seconds) / to_timestamp(string, format)",
    "把 Unix 秒或按指定模式表示的字符串转换为 TIMESTAMP。",
    "Convert Unix seconds or a patterned string to a TIMESTAMP.",
    "SELECT to_timestamp('2026-10-14', 'yyyy-MM-dd');",
  ),
  utc_timestamp: detail(
    "utc_timestamp()",
    "返回 UTC 当前时间戳。",
    "Return the current UTC timestamp.",
    "SELECT utc_timestamp();",
  ),
  from_utc_timestamp: detail(
    "from_utc_timestamp(timestamp, timezone)",
    "把 UTC 时间戳转换为指定时区的本地时间。",
    "Convert a UTC timestamp to local time in the named timezone.",
    "SELECT from_utc_timestamp(CAST('2026-10-14 00:00:00' AS TIMESTAMP), 'Asia/Shanghai');",
  ),
  to_utc_timestamp: detail(
    "to_utc_timestamp(timestamp, timezone)",
    "把指定时区的本地时间转换为 UTC。",
    "Convert local time in the named timezone to UTC.",
    "SELECT to_utc_timestamp(CAST('2026-10-14 08:00:00' AS TIMESTAMP), 'Asia/Shanghai');",
  ),
  appx_median: detail(
    "appx_median(expression)",
    "估计分组中值；返回输入中接近中间位置的一个值。",
    "Estimate the median of a group, returning an input value near its midpoint.",
    "SELECT appx_median(amount) FROM orders;",
  ),
  ndv: detail(
    "ndv(expression [, scale])",
    "近似计算非 NULL 值的不同值数量，可用 scale 调整精度。",
    "Approximate the number of distinct non-NULL values, optionally tuning precision with scale.",
    "SELECT ndv(customer_id) FROM orders;",
  ),
  stddev: detail(
    "stddev(expression)",
    "stddev_samp 的别名，计算样本标准差。",
    "Alias of stddev_samp: compute sample standard deviation.",
    "SELECT stddev(amount) FROM orders;",
  ),
  variance: detail(
    "variance(expression)",
    "variance_samp 的别名，计算样本方差。",
    "Alias of variance_samp: compute sample variance.",
    "SELECT variance(amount) FROM orders;",
  ),
  variance_pop: detail(
    "variance_pop(expression)",
    "计算总体方差，var_pop 的别名。",
    "Alias of var_pop: compute population variance.",
    "SELECT variance_pop(amount) FROM orders;",
  ),
  variance_samp: detail(
    "variance_samp(expression)",
    "计算样本方差，var_samp 的别名。",
    "Alias of var_samp: compute sample variance.",
    "SELECT variance_samp(amount) FROM orders;",
  ),
  fnv_hash: detail(
    "fnv_hash(expression)",
    "对输入值计算 64 位 FNV 哈希，用于分桶等用途。",
    "Compute a 64-bit FNV hash, useful for bucketing.",
    "SELECT fnv_hash('customer-42');",
  ),
  murmur_hash: detail(
    "murmur_hash(expression)",
    "计算输入值的 MurmurHash，返回整数哈希值。",
    "Compute an integer MurmurHash value.",
    "SELECT murmur_hash('customer-42');",
  ),
  parse_url: detail(
    "parse_url(url, part [, key])",
    "提取 HOST、PATH、QUERY 等 URL 部分；QUERY 可指定键。",
    "Extract URL parts such as HOST, PATH, or QUERY; QUERY can select a key.",
    "SELECT parse_url('https://example.com/items?id=42', 'HOST');",
  ),
  typeof: detail(
    "typeof(expression)",
    "返回表达式的 SQL 类型名称。",
    "Return the SQL type name of an expression.",
    "SELECT typeof(123);",
  ),
};

const DORIS: Record<string, FunctionDetail> = {
  ...SHARED,
  char_length: detail(
    "char_length(string)",
    "返回字符串的字符数；与按字节计数的 length 不同。",
    "Return the number of characters, unlike length which counts bytes.",
    "SELECT char_length('梳子');",
  ),
  group_concat: detail(
    "group_concat([DISTINCT] string [, separator] [ORDER BY expression [ASC | DESC]])",
    "连接组内字符串，可指定分隔符和组内排序。DISTINCT 与 ORDER BY 同时使用需 Doris 3.0.2 或更新版本。",
    "Concatenate group strings with an optional separator and ordering; combining DISTINCT and ORDER BY requires Doris 3.0.2 or later.",
    "SELECT group_concat(name, ', ' ORDER BY name) FROM customers;",
  ),
  date_format: detail(
    "date_format(datetime, format)",
    "按 %Y、%m、%d 等百分号格式符输出日期时间字符串。",
    "Format a datetime using percent patterns such as %Y, %m, and %d.",
    "SELECT date_format('2026-10-14 09:30:00', '%Y-%m-%d');",
  ),
  str_to_date: detail(
    "str_to_date(string, format)",
    "按百分号格式符解析日期时间字符串。",
    "Parse a datetime string using percent-format patterns.",
    "SELECT str_to_date('2026/10/14', '%Y/%m/%d');",
  ),
  unix_timestamp: detail(
    "unix_timestamp([datetime]) / unix_timestamp(string, format)",
    "返回 Unix 秒；解析字符串使用 %Y-%m-%d 等模式，受会话时区影响。",
    "Return Unix seconds; parse strings with patterns such as %Y-%m-%d using the session timezone.",
    "SELECT unix_timestamp('2026-10-14', '%Y-%m-%d');",
  ),
  from_unixtime: detail(
    "from_unixtime(seconds [, format])",
    "把 Unix 秒转为时间字符串；格式使用 %Y-%m-%d 等模式。",
    "Format Unix seconds as a datetime string with percent patterns.",
    "SELECT from_unixtime(0, '%Y-%m-%d %H:%i:%s');",
  ),
  date_add: detail(
    "date_add(datetime, INTERVAL quantity unit)",
    "按 INTERVAL 指定单位增加日期时间；天数也可使用 days_add。",
    "Add an INTERVAL in the specified unit; days_add is available for day counts.",
    "SELECT date_add('2026-10-14', INTERVAL 7 DAY);",
  ),
  date_sub: detail(
    "date_sub(datetime, INTERVAL quantity unit)",
    "按 INTERVAL 指定单位减少日期时间。",
    "Subtract an INTERVAL in the specified unit.",
    "SELECT date_sub('2026-10-14', INTERVAL 7 DAY);",
  ),
  date_trunc: detail(
    "date_trunc(datetime, unit)",
    "按 year、month、day 等单位截断日期时间；Doris 3.x 也接受 unit 在前的顺序。",
    "Truncate a datetime to year, month, day, etc.; Doris 3.x also accepts the unit-first order.",
    "SELECT date_trunc('2026-10-14 09:30:00', 'month');",
  ),
  days_add: detail(
    "days_add(datetime, days)",
    "向日期时间增加指定天数。",
    "Add the specified number of days to a datetime.",
    "SELECT days_add('2026-10-14', 7);",
  ),
  days_sub: detail(
    "days_sub(datetime, days)",
    "从日期时间减去指定天数。",
    "Subtract the specified number of days from a datetime.",
    "SELECT days_sub('2026-10-14', 7);",
  ),
  months_add: detail(
    "months_add(datetime, months)",
    "向日期时间增加月份；超过目标月份末日时调整为末日。",
    "Add months, adjusting days beyond the target month's end.",
    "SELECT months_add('2026-01-31', 1);",
  ),
  months_sub: detail(
    "months_sub(datetime, months)",
    "从日期时间减去指定月份。",
    "Subtract the specified number of months from a datetime.",
    "SELECT months_sub('2026-10-14', 1);",
  ),
  years_add: detail(
    "years_add(datetime, years)",
    "向日期时间增加指定年数。",
    "Add the specified number of years to a datetime.",
    "SELECT years_add('2026-10-14', 1);",
  ),
  timestampdiff: detail(
    "timestampdiff(unit, start_datetime, end_datetime)",
    "按指定单位计算结束时间减开始时间的整数差。",
    "Return the integer difference from start to end in the specified unit.",
    "SELECT timestampdiff(HOUR, '2026-10-14 08:00:00', '2026-10-14 10:00:00');",
  ),
  to_date: detail(
    "to_date(datetime)",
    "提取日期时间中的日期部分，返回 DATE。",
    "Extract a datetime's date component as a DATE.",
    "SELECT to_date('2026-10-14 09:30:00');",
  ),
  json_extract: detail(
    "json_extract(json, path [, path, ...])",
    "按 JSONPath 提取 JSON 值；字符串值保留 JSON 引号。",
    "Extract JSON values by JSONPath; string results retain their JSON quotes.",
    "SELECT json_extract('{\"name\":\"Ada\"}', '$.name');",
  ),
  json_extract_string: detail(
    "json_extract_string(json, path)",
    "按 JSONPath 提取字符串，返回不带 JSON 引号的文本。",
    "Extract a JSON string as text without JSON quotes.",
    "SELECT json_extract_string('{\"name\":\"Ada\"}', '$.name');",
  ),
  json_extract_int: detail(
    "json_extract_int(json, path)",
    "按 JSONPath 提取整数值。",
    "Extract an integer value at a JSONPath.",
    "SELECT json_extract_int('{\"quantity\":3}', '$.quantity');",
  ),
  json_extract_double: detail(
    "json_extract_double(json, path)",
    "按 JSONPath 提取 DOUBLE 值。",
    "Extract a DOUBLE value at a JSONPath.",
    "SELECT json_extract_double('{\"ratio\":0.5}', '$.ratio');",
  ),
  json_length: detail(
    "json_length(json [, path])",
    "返回 JSON 对象的成员数或数组元素数，可指定路径。",
    "Return JSON object member or array element count at an optional path.",
    "SELECT json_length('[1,2,3]');",
  ),
  get_json_string: detail(
    "get_json_string(json_string, path)",
    "从 JSON 文本中按路径提取字符串值。",
    "Extract a string value from JSON text at a path.",
    "SELECT get_json_string('{\"name\":\"Ada\"}', '$.name');",
  ),
  array_agg: detail(
    "array_agg([DISTINCT] expression)",
    "将组内值收集为数组；可用 DISTINCT 去重，不保证元素顺序。",
    "Collect group values into an array, optionally distinct; element order is not guaranteed.",
    "SELECT array_agg(customer_id) FROM orders;",
  ),
  collect_list: detail(
    "collect_list(expression)",
    "将组内非 NULL 值收集为数组，保留重复值。",
    "Collect non-NULL group values into an array, preserving duplicates.",
    "SELECT collect_list(customer_id) FROM orders;",
  ),
  collect_set: detail(
    "collect_set(expression)",
    "将组内非 NULL 值去重后收集为数组。",
    "Collect distinct non-NULL group values into an array.",
    "SELECT collect_set(customer_id) FROM orders;",
  ),
  array_contains: detail(
    "array_contains(array, value)",
    "判断数组中是否包含指定值。",
    "Test whether an array contains the specified value.",
    "SELECT array_contains([1,2,3], 2);",
  ),
  array_size: detail(
    "array_size(array)",
    "返回数组元素数量。",
    "Return the number of array elements.",
    "SELECT array_size([1,2,3]);",
  ),
  array_distinct: detail(
    "array_distinct(array)",
    "返回去重后的数组。",
    "Return an array with duplicate elements removed.",
    "SELECT array_distinct([1,1,2]);",
  ),
  array_sort: detail(
    "array_sort(array)",
    "按升序排列数组元素。",
    "Sort array elements in ascending order.",
    "SELECT array_sort([3,1,2]);",
  ),
  array_join: detail(
    "array_join(array, separator [, null_replacement])",
    "用分隔符把数组元素连接成字符串，可指定 NULL 的替代文本。",
    "Join array elements into a string, optionally replacing NULL elements.",
    "SELECT array_join(['a','b'], ',');",
  ),
  bitmap_union: detail(
    "bitmap_union(bitmap)",
    "聚合多行 BITMAP 的并集，返回 BITMAP；整数需先转为 to_bitmap。",
    "Aggregate the union of BITMAP values; convert integer IDs with to_bitmap first.",
    "SELECT bitmap_union(to_bitmap(customer_id)) FROM orders;",
  ),
  to_bitmap: detail(
    "to_bitmap(unsigned_integer)",
    "把非负整数转为只包含该值的 BITMAP。",
    "Convert an unsigned integer into a single-value BITMAP.",
    "SELECT to_bitmap(42);",
  ),
  bitmap_count: detail(
    "bitmap_count(bitmap)",
    "返回 BITMAP 中不同整数的数量。",
    "Return the number of distinct integers in a BITMAP.",
    "SELECT bitmap_count(to_bitmap(42));",
  ),
  bitmap_union_count: detail(
    "bitmap_union_count(bitmap)",
    "聚合 BITMAP 并集后直接返回不同值数量。",
    "Aggregate a BITMAP union and return its distinct-value count.",
    "SELECT bitmap_union_count(to_bitmap(customer_id)) FROM orders;",
  ),
  bitmap_contains: detail(
    "bitmap_contains(bitmap, value)",
    "判断 BITMAP 中是否包含指定非负整数。",
    "Test whether a BITMAP contains the supplied unsigned integer.",
    "SELECT bitmap_contains(to_bitmap(42), 42);",
  ),
  bitmap_and: detail(
    "bitmap_and(bitmap1, bitmap2 [, bitmap, ...])",
    "返回多个 BITMAP 的交集。",
    "Return the intersection of BITMAP arguments.",
    "SELECT bitmap_and(to_bitmap(42), to_bitmap(42));",
  ),
  bitmap_or: detail(
    "bitmap_or(bitmap1, bitmap2 [, bitmap, ...])",
    "返回多个 BITMAP 的并集。",
    "Return the union of BITMAP arguments.",
    "SELECT bitmap_or(to_bitmap(1), to_bitmap(2));",
  ),
  bitmap_to_string: detail(
    "bitmap_to_string(bitmap)",
    "将 BITMAP 中的整数转为逗号分隔字符串。",
    "Convert BITMAP integers into a comma-separated string.",
    "SELECT bitmap_to_string(to_bitmap(42));",
  ),
  hll_hash: detail(
    "hll_hash(expression)",
    "将值散列为 HLL 对象，供 hll_union 或 hll_union_agg 聚合。",
    "Hash a value into an HLL object for hll_union or hll_union_agg aggregation.",
    "SELECT hll_hash('customer-42');",
  ),
  hll_union: detail(
    "hll_union(hll)",
    "聚合 HLL 对象并返回合并后的 HLL；普通值需先用 hll_hash。",
    "Merge HLL objects into an HLL result; convert ordinary values with hll_hash.",
    "SELECT hll_union(hll_hash(customer_id)) FROM orders;",
  ),
  hll_union_agg: detail(
    "hll_union_agg(hll)",
    "聚合 HLL 对象并返回近似不同值数量。",
    "Merge HLL objects and return an approximate distinct count.",
    "SELECT hll_union_agg(hll_hash(customer_id)) FROM orders;",
  ),
  hll_cardinality: detail(
    "hll_cardinality(hll)",
    "读取一个 HLL 对象的近似不同值数量。",
    "Return an HLL object's approximate distinct count.",
    "SELECT hll_cardinality(hll_hash('customer-42'));",
  ),
  approx_count_distinct: detail(
    "approx_count_distinct(expression)",
    "使用近似算法计算不同值数量，适合大规模去重统计。",
    "Approximate the distinct count, useful for large cardinality aggregations.",
    "SELECT approx_count_distinct(customer_id) FROM orders;",
  ),
  percentile: detail(
    "percentile(expression, percentile)",
    "计算指定分位点，分位参数在 0–1 之间；大数据可用 percentile_approx。",
    "Compute a percentile between 0 and 1; percentile_approx is available for large inputs.",
    "SELECT percentile(amount, 0.5) FROM orders;",
  ),
  percentile_approx: detail(
    "percentile_approx(expression, percentile [, compression])",
    "近似计算指定分位点，可调压缩参数以平衡精度与内存。",
    "Estimate a percentile, optionally tuning compression to trade accuracy for memory.",
    "SELECT percentile_approx(amount, 0.95) FROM orders;",
  ),
  any_value: detail(
    "any_value(expression)",
    "返回组内任意非 NULL 值，不保证选择哪一行。",
    "Return an arbitrary non-NULL group value; the chosen row is not deterministic.",
    "SELECT any_value(customer_id) FROM orders;",
  ),
  topn: detail(
    "topn(expression, count [, expansion_rate])",
    "返回最常见值及频次的近似 Top N 结果。",
    "Return approximate top-N frequent values and their counts.",
    "SELECT topn(customer_id, 5) FROM orders;",
  ),
  stddev: detail(
    "stddev(expression)",
    "stddev_pop 的别名，计算总体标准差；与 Impala 的 stddev 含义不同。",
    "Alias of stddev_pop: population standard deviation, unlike Impala's stddev.",
    "SELECT stddev(amount) FROM orders;",
  ),
  variance: detail(
    "variance(expression)",
    "var_pop 的别名，计算总体方差；与 Impala 的 variance 含义不同。",
    "Alias of var_pop: population variance, unlike Impala's variance.",
    "SELECT variance(amount) FROM orders;",
  ),
};



const HIVE: Record<string, FunctionDetail> = {
  get_json_object: detail(
    "get_json_object(json_string, path)",
    "按 JSONPath（如 $.a.b）从 JSON 字符串取值，返回字符串；路径不存在返回 NULL。",
    "Extract a value from a JSON string by JSONPath (such as $.a.b) as a string; NULL if the path is missing.",
    `SELECT get_json_object('{"a":{"b":1}}', '$.a.b');`,
  ),
  json_tuple: detail(
    "json_tuple(json_string, key1, key2, ...)",
    "一次取 JSON 字符串的多个顶层键，返回多列字符串；常配合 LATERAL VIEW 使用。",
    "Extract several top-level keys of a JSON string at once as string columns; usually used with LATERAL VIEW.",
    `SELECT json_tuple('{"a":1,"b":2}', 'a', 'b');`,
  ),
  parse_url: detail(
    "parse_url(url, part[, key])",
    "取出 URL 的指定部分：HOST、PATH、QUERY、REF、PROTOCOL 等；part 为 QUERY 时可再给 key 取单个参数。",
    "Extract a part of a URL (HOST, PATH, QUERY, REF, PROTOCOL, ...); with QUERY, an optional key returns one parameter.",
    "SELECT parse_url('https://example.com/p?id=7', 'QUERY', 'id');",
  ),
  regexp_extract: detail(
    "regexp_extract(string, pattern[, index])",
    "返回第一个匹配中的第 index 个捕获组（默认 1，0 为整个匹配）；不匹配返回空字符串。字符串里的反斜杠要写两遍。",
    "Return capture group index (default 1, 0 for the whole match) of the first match; empty string if none. Double the backslashes in string literals.",
    "SELECT regexp_extract('100-200', '(\\\\d+)-(\\\\d+)', 2);",
  ),
  regexp_replace: detail(
    "regexp_replace(string, pattern, replacement)",
    "把所有匹配正则的子串替换为 replacement。",
    "Replace every substring matching the regex with the replacement.",
    "SELECT regexp_replace('2026-10-14', '-', '');",
  ),
  split: detail(
    "split(string, pattern)",
    "按正则拆分字符串，返回数组；分隔符是正则，. 和 | 等需要转义。",
    "Split a string around regex matches into an array; escape regex metacharacters such as . and |.",
    "SELECT split('a,b,c', ',');",
  ),
  concat_ws: detail(
    "concat_ws(separator, string | array<string>, ...)",
    "用分隔符连接多个字符串或字符串数组，跳过 NULL。",
    "Join strings or string arrays with a separator, skipping NULLs.",
    "SELECT concat_ws('-', 'a', NULL, 'b');",
  ),
  collect_list: detail(
    "collect_list(expression)",
    "把分组内的值收集成数组，保留重复值、跳过 NULL；顺序不保证。",
    "Collect the group's values into an array, keeping duplicates and skipping NULLs; order is not guaranteed.",
    "SELECT collect_list(x) FROM (SELECT 1 AS x UNION ALL SELECT 1 UNION ALL SELECT 2) t;",
  ),
  collect_set: detail(
    "collect_set(expression)",
    "把分组内的值去重后收集成数组，跳过 NULL；顺序不保证。",
    "Collect the group's distinct values into an array, skipping NULLs; order is not guaranteed.",
    "SELECT collect_set(x) FROM (SELECT 1 AS x UNION ALL SELECT 1 UNION ALL SELECT 2) t;",
  ),
  explode: detail(
    "explode(array | map)",
    "把数组展开成多行（map 展开成 key、value 两列）；在 SELECT 里单独使用，或配合 LATERAL VIEW。",
    "Turn an array into rows (a map into key/value columns); use it alone in SELECT or with LATERAL VIEW.",
    "SELECT explode(array(10, 20));",
  ),
  posexplode: detail(
    "posexplode(array)",
    "像 explode 一样展开数组，额外返回从 0 开始的位置列 pos。",
    "Like explode for arrays, plus a zero-based position column pos.",
    "SELECT posexplode(array('a', 'b'));",
  ),
  nvl: detail(
    "nvl(value, default_value)",
    "value 为 NULL 时返回 default_value，否则返回 value。",
    "Return default_value when value is NULL, otherwise value.",
    "SELECT nvl(NULL, 'N/A');",
  ),
  from_unixtime: detail(
    "from_unixtime(unix_seconds[, format])",
    "把 Unix 秒数按会话时区格式化为字符串，格式用 Java 日期模式（默认 yyyy-MM-dd HH:mm:ss）。",
    "Format Unix seconds in the session time zone using a Java date pattern (default yyyy-MM-dd HH:mm:ss).",
    "SELECT from_unixtime(0, 'yyyy-MM-dd');",
  ),
  unix_timestamp: detail(
    "unix_timestamp([time_string[, format]])",
    "返回当前或指定时间的 Unix 秒数；字符串按 format（默认 yyyy-MM-dd HH:mm:ss）在会话时区解析。",
    "Return Unix seconds for now or for a string parsed with format (default yyyy-MM-dd HH:mm:ss) in the session time zone.",
    "SELECT unix_timestamp('2026-10-14', 'yyyy-MM-dd');",
  ),
  to_date: detail(
    "to_date(date_or_timestamp)",
    "取日期或时间戳的日期部分。",
    "Return the date part of a date or timestamp.",
    "SELECT to_date('2026-10-14 08:30:00');",
  ),
  date_add: detail(
    "date_add(start_date, num_days)",
    "返回 start_date 之后 num_days 天的日期。",
    "Return the date num_days after start_date.",
    "SELECT date_add('2026-10-14', 7);",
  ),
  date_sub: detail(
    "date_sub(start_date, num_days)",
    "返回 start_date 之前 num_days 天的日期。",
    "Return the date num_days before start_date.",
    "SELECT date_sub('2026-10-14', 7);",
  ),
  datediff: detail(
    "datediff(end_date, start_date)",
    "返回 end_date 减 start_date 的天数。",
    "Return the number of days from start_date to end_date.",
    "SELECT datediff('2026-10-14', '2026-10-01');",
  ),
  trunc: detail(
    "trunc(date, format) / trunc(number[, decimals])",
    "日期截断到当月、当季或当年的第一天（format 取 MM、Q、YYYY）；数值按小数位截断。",
    "Truncate a date to the first day of its month, quarter or year (format MM, Q, YYYY); truncate a number to decimals.",
    "SELECT trunc('2026-10-14', 'MM');",
  ),
  add_months: detail(
    "add_months(start_date, num_months[, output_format])",
    "返回加 num_months 个月后的日期；月末日期加到短月时取那个月的最后一天。",
    "Return the date num_months later; a month-end date maps to the last day of a shorter month.",
    "SELECT add_months('2026-01-31', 1);",
  ),
  last_day: detail(
    "last_day(date)",
    "返回日期所在月份的最后一天。",
    "Return the last day of the date's month.",
    "SELECT last_day('2026-02-14');",
  ),
  substr: detail(
    "substr(string, start[, length])",
    "从第 start 个字符（从 1 开始，负数从末尾数）截取 length 个字符，省略则到末尾。",
    "Take length characters from position start (1-based; negative counts from the end), or to the end.",
    "SELECT substr('Spark SQL', 7, 3);",
  ),
  substring: detail(
    "substring(string, start[, length])",
    "与 substr 相同：从第 start 个字符（从 1 开始）截取 length 个字符。",
    "Same as substr: take length characters from 1-based position start.",
    "SELECT substring('Spark SQL', 7);",
  ),
  instr: detail(
    "instr(string, substring[, position[, occurrence]])",
    "返回 substring 第 occurrence 次出现的位置（从 1 开始），找不到返回 0。",
    "Return the 1-based position of the given occurrence of substring, or 0 if not found.",
    "SELECT instr('SparkSQL', 'SQL');",
  ),
  lpad: detail(
    "lpad(string, length, pad)",
    "在左侧用 pad 填充到 length 个字符；原串更长时截断到 length。",
    "Left-pad with pad to length characters; a longer string is cut to length.",
    "SELECT lpad('7', 3, '0');",
  ),
  rpad: detail(
    "rpad(string, length, pad)",
    "在右侧用 pad 填充到 length 个字符；原串更长时截断到 length。",
    "Right-pad with pad to length characters; a longer string is cut to length.",
    "SELECT rpad('7', 3, '0');",
  ),
  size: detail(
    "size(array | map)",
    "返回数组或 map 的元素个数；输入为 NULL 时返回 -1。",
    "Return the number of elements of an array or map; -1 for NULL input.",
    "SELECT size(array('a', 'b', 'c'));",
  ),
  named_struct: detail(
    "named_struct(name1, value1, name2, value2, ...)",
    "按字段名和值构造一个 struct。",
    "Build a struct from field names and values.",
    "SELECT named_struct('id', 1, 'name', 'A');",
  ),
  ntile: detail(
    "ntile(n) OVER ([PARTITION BY ...] ORDER BY ...)",
    "把窗口分区内的有序行尽量平均地分成 n 个桶，返回桶号（从 1 开始）。",
    "Split each ordered window partition into n buckets as evenly as possible and return the 1-based bucket number.",
    "SELECT x, ntile(2) OVER (ORDER BY x) FROM (SELECT 1 AS x UNION ALL SELECT 2 UNION ALL SELECT 3) t;",
  ),
  percentile: detail(
    "percentile(integer_column, p | array(p1, ...))",
    "返回精确百分位数，p 在 0 到 1 之间；Hive 只接受整数列，小数列用 percentile_approx。",
    "Return the exact percentile, p between 0 and 1; Hive accepts integer columns only (use percentile_approx otherwise).",
    "SELECT percentile(x, 0.5) FROM (SELECT 1 AS x UNION ALL SELECT 3) t;",
  ),
  percentile_approx: detail(
    "percentile_approx(column, p | array(p1, ...)[, accuracy])",
    "近似百分位数，适合大数据量；accuracy 越大越精确，默认 10000。",
    "Approximate percentile for large data; a larger accuracy is more precise (default 10000).",
    "SELECT percentile_approx(x, 0.5) FROM (SELECT 1 AS x UNION ALL SELECT 2 UNION ALL SELECT 3) t;",
  ),
  hash: detail(
    "hash(expression, ...)",
    "计算参数的整数哈希值；不同引擎的结果不通用。",
    "Compute an integer hash of the arguments; results are not portable across engines.",
    "SELECT hash('A', 1);",
  ),
  md5: detail(
    "md5(string | binary)",
    "返回 MD5 校验值的 32 位十六进制字符串。",
    "Return the MD5 checksum as a 32-character hex string.",
    "SELECT md5('ABC');",
  ),
  sha2: detail(
    "sha2(string | binary, bit_length)",
    "返回 SHA-2 校验值的十六进制字符串；bit_length 取 224、256、384、512，0 等同 256。",
    "Return a SHA-2 checksum as hex; bit_length is 224, 256, 384 or 512 (0 means 256).",
    "SELECT sha2('ABC', 256);",
  ),
  length: detail(
    "length(string | binary)",
    "返回字符串的字符数（二进制为字节数），末尾空格也算。",
    "Return the character count of a string (bytes for binary), trailing spaces included.",
    "SELECT length('Spark SQL');",
  ),
  ceil: detail(
    "ceil(number)",
    "向上取整：不小于参数的最小整数。",
    "Round up to the smallest integer not less than the argument.",
    "SELECT ceil(-0.1);",
  ),
  ceiling: detail(
    "ceiling(number)",
    "与 ceil 相同，向上取整。",
    "Same as ceil: round up.",
    "SELECT ceiling(4.2);",
  ),
};

const SPARK: Record<string, FunctionDetail> = {
  ...HIVE,
  regexp_replace: detail(
    "regexp_replace(string, pattern, replacement[, position])",
    "把所有匹配正则的子串替换为 replacement；position 指定从第几个字符开始找（默认 1）。",
    "Replace every regex match with the replacement; position sets where to start searching (default 1).",
    "SELECT regexp_replace('2026-10-14', '-', '');",
  ),
  split: detail(
    "split(string, pattern[, limit])",
    "按正则拆分字符串，返回数组；limit > 0 时数组最多 limit 个元素。分隔符是正则，. 和 | 等需要转义。",
    "Split a string around regex matches into an array of at most limit elements when limit > 0; escape regex metacharacters.",
    "SELECT split('a,b,c', ',', 2);",
  ),
  nvl: detail(
    "nvl(value, default_value)",
    "value 为 NULL 时返回 default_value，否则返回 value；只接受两个参数。",
    "Return default_value when value is NULL, otherwise value; exactly two arguments.",
    "SELECT nvl(NULL, 'N/A');",
  ),
  to_date: detail(
    "to_date(date_string[, format])",
    "按 format 把字符串解析为日期；省略 format 时按标准日期转换，无法解析返回 NULL。",
    "Parse a string into a date with format; without format it uses standard date casting. NULL on invalid input.",
    "SELECT to_date('2026/10/14', 'yyyy/MM/dd');",
  ),
  trunc: detail(
    "trunc(date, format)",
    "把日期截断到 format 指定的单位：YEAR、QUARTER、MONTH（MM）、WEEK。",
    "Truncate a date to the unit in format: YEAR, QUARTER, MONTH (MM) or WEEK.",
    "SELECT trunc('2026-10-14', 'MM');",
  ),
  add_months: detail(
    "add_months(start_date, num_months)",
    "返回加 num_months 个月后的日期；月末日期加到短月时取那个月的最后一天。",
    "Return the date num_months later; a month-end date maps to the last day of a shorter month.",
    "SELECT add_months('2026-01-31', 1);",
  ),
  instr: detail(
    "instr(string, substring)",
    "返回 substring 第一次出现的位置（从 1 开始），找不到返回 0。",
    "Return the 1-based position of the first occurrence of substring, or 0 if not found.",
    "SELECT instr('SparkSQL', 'SQL');",
  ),
  lpad: detail(
    "lpad(string, length[, pad])",
    "在左侧用 pad（默认空格）填充到 length 个字符；原串更长时截断到 length。",
    "Left-pad with pad (default space) to length characters; a longer string is cut to length.",
    "SELECT lpad('7', 3, '0');",
  ),
  rpad: detail(
    "rpad(string, length[, pad])",
    "在右侧用 pad（默认空格）填充到 length 个字符；原串更长时截断到 length。",
    "Right-pad with pad (default space) to length characters; a longer string is cut to length.",
    "SELECT rpad('7', 3, '0');",
  ),
  percentile: detail(
    "percentile(column, p | array(p1, ...)[, frequency])",
    "返回精确百分位数（相邻值之间插值），p 在 0 到 1 之间。",
    "Return the exact percentile (interpolating between values), p between 0 and 1.",
    "SELECT percentile(x, 0.5) FROM (SELECT 1 AS x UNION ALL SELECT 3) t;",
  ),
  ceil: detail(
    "ceil(number[, scale])",
    "向上取整；给 scale 时保留 scale 位小数向上取。",
    "Round up; with scale, round up to that many decimal places.",
    "SELECT ceil(3.141, 2);",
  ),
  ceiling: detail(
    "ceiling(number[, scale])",
    "与 ceil 相同，向上取整。",
    "Same as ceil: round up.",
    "SELECT ceiling(4.2);",
  ),
  date_trunc: detail(
    "date_trunc(unit, timestamp)",
    "把时间戳截断到 unit：YEAR、QUARTER、MONTH（MM）、WEEK、DAY、HOUR、MINUTE 等，返回时间戳。",
    "Truncate a timestamp to unit (YEAR, QUARTER, MONTH/MM, WEEK, DAY, HOUR, MINUTE, ...) and return a timestamp.",
    "SELECT date_trunc('MM', '2026-10-14 08:30:00');",
  ),
  date_part: detail(
    "date_part(field, source)",
    "从日期、时间戳或间隔中取出 field（YEAR、MONTH、DAY、HOUR 等），等同 EXTRACT。",
    "Extract field (YEAR, MONTH, DAY, HOUR, ...) from a date, timestamp or interval, like EXTRACT.",
    "SELECT date_part('YEAR', TIMESTAMP '2026-10-14 08:30:00');",
  ),
};


const DUCKDB: Record<string, FunctionDetail> = {
  ceil: detail("ceil(number)", "向上取整。", "Round up.", "SELECT ceil(17.4);"),
  ceiling: detail(
    "ceiling(number)",
    "与 ceil 相同，向上取整。",
    "Same as ceil: round up.",
    "SELECT ceiling(17.4);",
  ),
  length: detail(
    "length(string | list)",
    "返回字符串的字符数；传入列表时返回元素个数。",
    "Return the character count of a string, or the number of elements of a list.",
    "SELECT length('Hello');",
  ),
  substr: detail(
    "substr(string, start[, length])",
    "从第 start 个字符（从 1 开始）截取 length 个字符，省略则到末尾。",
    "Take length characters from 1-based position start, or to the end.",
    "SELECT substr('Hello', 2, 3);",
  ),
  substring: detail(
    "substring(string, start[, length])",
    "与 substr 相同：从第 start 个字符（从 1 开始）截取。",
    "Same as substr: take characters from 1-based position start.",
    "SELECT substring('Hello', 2);",
  ),
  now: detail(
    "now()",
    "返回当前时间戳（带时区），同一事务内不变。",
    "Return the current timestamp with time zone, fixed within a transaction.",
    "SELECT now();",
  ),
  date_trunc: detail(
    "date_trunc(part, timestamp)",
    "把时间戳截断到 part：year、quarter、month、week、day、hour 等。",
    "Truncate a timestamp to part: year, quarter, month, week, day, hour, ...",
    "SELECT date_trunc('month', TIMESTAMP '2026-10-14 08:30:00');",
  ),
  date_part: detail(
    "date_part(part, date_or_timestamp)",
    "取出日期时间的某个字段（year、month、day、hour 等），等同 EXTRACT。",
    "Extract a field (year, month, day, hour, ...) from a date or timestamp, like EXTRACT.",
    "SELECT date_part('year', DATE '2026-10-14');",
  ),
  strftime: detail(
    "strftime(date_or_timestamp, format)",
    "按 % 格式（%Y-%m-%d %H:%M:%S）把日期时间格式化为字符串。",
    "Format a date or timestamp as a string with % codes (%Y-%m-%d %H:%M:%S).",
    "SELECT strftime(DATE '2026-10-14', '%Y/%m/%d');",
  ),
  strptime: detail(
    "strptime(string, format)",
    "按 % 格式把字符串解析为时间戳；解析失败会报错，想得到 NULL 用 try_strptime。",
    "Parse a string into a timestamp with % codes; fails on bad input (use try_strptime for NULL).",
    "SELECT strptime('2026-10-14 08:30', '%Y-%m-%d %H:%M');",
  ),
  string_agg: detail(
    "string_agg(expression[, separator] [ORDER BY ...])",
    "把分组内的字符串用分隔符连接成一个（默认逗号）；可在括号里 ORDER BY。",
    "Concatenate the group's strings with a separator (default comma); ORDER BY may go inside the parentheses.",
    "SELECT string_agg(x, '-' ORDER BY x) FROM (VALUES ('b'), ('a')) t(x);",
  ),
  array_agg: detail(
    "array_agg(expression [ORDER BY ...])",
    "把分组内的值收集成列表，保留重复值和 NULL。",
    "Collect the group's values into a list, keeping duplicates and NULLs.",
    "SELECT array_agg(x ORDER BY x) FROM (VALUES (2), (1)) t(x);",
  ),
  list: detail(
    "list(expression [ORDER BY ...])",
    "与 array_agg 相同，把分组内的值收集成列表。",
    "Same as array_agg: collect the group's values into a list.",
    "SELECT list(x ORDER BY x) FROM (VALUES (2), (1)) t(x);",
  ),
  list_aggregate: detail(
    "list_aggregate(list, 'aggregate_name')",
    "对列表的元素执行一个聚合函数（如 'min'、'sum'、'string_agg'）。",
    "Run an aggregate function (such as 'min', 'sum', 'string_agg') over a list's elements.",
    "SELECT list_aggregate([1, 2, NULL], 'min');",
  ),
  unnest: detail(
    "unnest(list)",
    "把列表展开成多行。",
    "Expand a list into rows.",
    "SELECT unnest([1, 2, 3]);",
  ),
  array_length: detail(
    "array_length(list)",
    "返回列表的元素个数。",
    "Return the number of elements in a list.",
    "SELECT array_length([1, 2, 3]);",
  ),
  string_split: detail(
    "string_split(string, separator)",
    "按分隔符拆分成列表；分隔符是普通字符串，不是正则。",
    "Split a string into a list by a plain (non-regex) separator.",
    "SELECT string_split('a,b,c', ',');",
  ),
  regexp_extract: detail(
    "regexp_extract(string, pattern[, group])",
    "返回第一个匹配中的捕获组 group（默认 0，即整个匹配；和 Hive/Spark 默认 1 不同）；不匹配返回空字符串。",
    "Return capture group group of the first match (default 0, the whole match, unlike Hive/Spark's 1); empty string if none.",
    "SELECT regexp_extract('2026-10-14', '(\\d+)-(\\d+)', 2);",
  ),
  regexp_replace: detail(
    "regexp_replace(string, pattern, replacement[, options])",
    "默认只替换第一个匹配；options 传 'g' 替换全部。",
    "Replace only the first match by default; pass options 'g' to replace all.",
    "SELECT regexp_replace('2026-10-14', '-', '', 'g');",
  ),
  json_extract: detail(
    "json_extract(json, path)",
    "按 JSONPath 取值，返回 JSON；要字符串用 json_extract_string。",
    "Extract a value by JSONPath as JSON; use json_extract_string for text.",
    `SELECT json_extract('{"a":{"b":1}}', '$.a.b');`,
  ),
  json_extract_string: detail(
    "json_extract_string(json, path)",
    "按 JSONPath 取值，返回字符串。",
    "Extract a value by JSONPath as a string.",
    `SELECT json_extract_string('{"a":"x"}', '$.a');`,
  ),
  json_object: detail(
    "json_object(key1, value1, ...)",
    "按键值对构造 JSON 对象。",
    "Build a JSON object from key/value pairs.",
    "SELECT json_object('id', 1, 'name', 'A');",
  ),
  ifnull: detail(
    "ifnull(value, default_value)",
    "value 为 NULL 时返回 default_value，否则返回 value。",
    "Return default_value when value is NULL, otherwise value.",
    "SELECT ifnull(NULL, 'N/A');",
  ),
  greatest: detail(
    "greatest(value1, value2, ...)",
    "返回参数中的最大值，NULL 被忽略；字符串按字典序比较。",
    "Return the largest argument, ignoring NULLs; strings compare lexicographically.",
    "SELECT greatest(3, NULL, 7);",
  ),
  least: detail(
    "least(value1, value2, ...)",
    "返回参数中的最小值，NULL 被忽略；字符串按字典序比较。",
    "Return the smallest argument, ignoring NULLs; strings compare lexicographically.",
    "SELECT least(3, NULL, 7);",
  ),
  random: detail(
    "random()",
    "返回 0 到 1 之间的随机数。",
    "Return a random number between 0 and 1.",
    "SELECT random();",
  ),
  md5: detail(
    "md5(string)",
    "返回 MD5 校验值的 32 位十六进制字符串。",
    "Return the MD5 checksum as a 32-character hex string.",
    "SELECT md5('abc');",
  ),
  lpad: detail(
    "lpad(string, length, pad)",
    "在左侧用 pad 填充到 length 个字符；原串更长时截断到 length。",
    "Left-pad with pad to length characters; a longer string is cut to length.",
    "SELECT lpad('7', 3, '0');",
  ),
  rpad: detail(
    "rpad(string, length, pad)",
    "在右侧用 pad 填充到 length 个字符；原串更长时截断到 length。",
    "Right-pad with pad to length characters; a longer string is cut to length.",
    "SELECT rpad('7', 3, '0');",
  ),
};

const OVERRIDES: Partial<Record<SqlDialect, Record<string, FunctionDetail>>> = {
  oracle: {
    concat: detail(
      "concat(string1, string2)",
      "Oracle CONCAT 只接受两个字符串；连接多个字符串可使用 ||。",
      "Oracle CONCAT accepts exactly two strings; use || for multiple strings.",
      "SELECT concat('shu', 'zi') FROM dual;",
    ),
  },
  sqlserver: {
    round: detail(
      "round(number, decimals [, operation])",
      "SQL Server 必须指定小数位；operation 非零时截断而不四舍五入。",
      "SQL Server requires decimals; a nonzero operation truncates rather than rounds.",
      "SELECT round(12.345, 2);",
    ),
  },
  clickhouse: {
    nullif: detail(
      "nullIf(value1, value2)",
      "两值相等时返回 NULL；ClickHouse 函数名区分大小写。",
      "Return NULL for equal values; ClickHouse function names are case-sensitive.",
      "SELECT nullIf(0, 0);",
    ),
  },
};


export const referenceFunctionNames = (dialect: SqlDialect): string[] =>
  Object.keys(dialect === "impala" ? IMPALA : dialect === "doris" ? DORIS : {});


const ENGINES: Partial<Record<SqlDialect, Record<string, FunctionDetail>>> = {
  impala: IMPALA,
  doris: DORIS,
  hive: HIVE,
  spark: SPARK,
  duckdb: DUCKDB,
};


export function functionReference(dialect: SqlDialect, name: string): FunctionDetail | undefined {
  const key = name.toLowerCase();
  const reference = (ENGINES[dialect] ?? OVERRIDES[dialect])?.[key] ?? COMMON[key];
  if (dialect === "oracle" && reference && !/\bFROM\b/i.test(reference.example)) {
    return { ...reference, example: reference.example.replace(/;$/, " FROM dual;") };
  }
  return reference;
}
