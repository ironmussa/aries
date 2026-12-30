{#- Small helpers that give identical results on ClickHouse and DuckDB. -#}

{% macro json_str(col, key) %}{{ return(adapter.dispatch('json_str', 'aries_metrics')(col, key)) }}{% endmacro %}
{% macro clickhouse__json_str(col, key) %}if(JSONHas({{ col }}, '{{ key }}'), JSONExtractString({{ col }}, '{{ key }}'), NULL){% endmacro %}
{% macro default__json_str(col, key) %}json_extract_string({{ col }}, '$.{{ key }}'){% endmacro %}

{% macro json_num(col, key) %}{{ return(adapter.dispatch('json_num', 'aries_metrics')(col, key)) }}{% endmacro %}
{% macro clickhouse__json_num(col, key) %}if(JSONHas({{ col }}, '{{ key }}'), JSONExtractFloat({{ col }}, '{{ key }}'), NULL){% endmacro %}
{% macro default__json_num(col, key) %}CAST(json_extract({{ col }}, '$.{{ key }}') AS DOUBLE){% endmacro %}

{% macro json_bool(col, key) %}{{ return(adapter.dispatch('json_bool', 'aries_metrics')(col, key)) }}{% endmacro %}
{% macro clickhouse__json_bool(col, key) %}if(JSONHas({{ col }}, '{{ key }}'), JSONExtractBool({{ col }}, '{{ key }}') = 1, NULL){% endmacro %}
{% macro default__json_bool(col, key) %}CAST(json_extract({{ col }}, '$.{{ key }}') AS BOOLEAN){% endmacro %}

{#- Text at a two-level path, such as device.model in the raw envelope. -#}
{% macro json_str2(col, a, b) %}{{ return(adapter.dispatch('json_str2', 'aries_metrics')(col, a, b)) }}{% endmacro %}
{% macro clickhouse__json_str2(col, a, b) %}if(JSONHas({{ col }}, '{{ a }}', '{{ b }}'), JSONExtractString({{ col }}, '{{ a }}', '{{ b }}'), NULL){% endmacro %}
{% macro default__json_str2(col, a, b) %}json_extract_string({{ col }}, '$.{{ a }}.{{ b }}'){% endmacro %}

{#- Raw JSON text of a nested value, such as properties.context. -#}
{% macro json_raw(col, key) %}{{ return(adapter.dispatch('json_raw', 'aries_metrics')(col, key)) }}{% endmacro %}
{% macro clickhouse__json_raw(col, key) %}if(JSONHas({{ col }}, '{{ key }}'), JSONExtractRaw({{ col }}, '{{ key }}'), NULL){% endmacro %}
{% macro default__json_raw(col, key) %}CAST(json_extract({{ col }}, '$.{{ key }}') AS VARCHAR){% endmacro %}

{% macro to_date(ts) %}CAST({{ ts }} AS DATE){% endmacro %}

{% macro add_days(d, n) %}{{ return(adapter.dispatch('add_days', 'aries_metrics')(d, n)) }}{% endmacro %}
{% macro clickhouse__add_days(d, n) %}addDays({{ d }}, {{ n }}){% endmacro %}
{% macro default__add_days(d, n) %}CAST({{ d }} + to_days(CAST({{ n }} AS INTEGER)) AS DATE){% endmacro %}

{#- The day used to decide whether a cohort day has ended. -#}
{% macro as_of_date() %}{{ return(adapter.dispatch('as_of_date', 'aries_metrics')()) }}{% endmacro %}
{% macro clickhouse__as_of_date() %}{% if var('as_of_date') %}toDate('{{ var("as_of_date") }}'){% else %}today(){% endif %}{% endmacro %}
{% macro default__as_of_date() %}{% if var('as_of_date') %}DATE '{{ var("as_of_date") }}'{% else %}current_date{% endif %}{% endmacro %}

{#- Exact median with linear interpolation between the two middle values. -#}
{% macro median_exact(x) %}{{ return(adapter.dispatch('median_exact', 'aries_metrics')(x)) }}{% endmacro %}
{% macro clickhouse__median_exact(x) %}quantileExactInclusive(0.5)({{ x }}){% endmacro %}
{% macro default__median_exact(x) %}quantile_cont({{ x }}, 0.5){% endmacro %}

{#- Exact quantile q (0..1) with interpolation, the same on both engines. -#}
{% macro quantile_exact(x, q) %}{{ return(adapter.dispatch('quantile_exact', 'aries_metrics')(x, q)) }}{% endmacro %}
{% macro clickhouse__quantile_exact(x, q) %}quantileExactInclusive({{ q }})({{ x }}){% endmacro %}
{% macro default__quantile_exact(x, q) %}quantile_cont({{ x }}, {{ q }}){% endmacro %}

{#- Previous value in a window, or the default for the first row. -#}
{% macro lag_value(x, default, partition_by, order_by) %}{{ return(adapter.dispatch('lag_value', 'aries_metrics')(x, default, partition_by, order_by)) }}{% endmacro %}
{% macro clickhouse__lag_value(x, default, partition_by, order_by) %}lagInFrame({{ x }}, 1, {{ default }}) OVER (PARTITION BY {{ partition_by }} ORDER BY {{ order_by }} ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING){% endmacro %}
{% macro default__lag_value(x, default, partition_by, order_by) %}lag({{ x }}, 1, {{ default }}) OVER (PARTITION BY {{ partition_by }} ORDER BY {{ order_by }}){% endmacro %}

{% macro safe_div(a, b) %}CASE WHEN ({{ b }}) = 0 OR ({{ b }}) IS NULL THEN NULL ELSE ({{ a }}) / ({{ b }}) END{% endmacro %}

{#- When this run started; every metric table exposes it as refreshed_at. -#}
{% macro refreshed_at() %}CAST('{{ run_started_at.strftime("%Y-%m-%d %H:%M:%S") }}' AS {{ dbt.type_timestamp() }}){% endmacro %}

{% macro string_type() %}{{ return(adapter.dispatch('string_type', 'aries_metrics')()) }}{% endmacro %}
{% macro clickhouse__string_type() %}String{% endmacro %}
{% macro default__string_type() %}VARCHAR{% endmacro %}

{#- A property looked up by a key held in a column (journey steps, encounter keys): first at
    the top level of the JSON, then in its context object. Strings come back as text;
    numbers and booleans as their JSON text (3, true). -#}
{% macro json_prop_str(col, key_expr) %}{{ return(adapter.dispatch('json_prop_str', 'aries_metrics')(col, key_expr)) }}{% endmacro %}
{% macro clickhouse__json_prop_str(col, key_expr) %}if(JSONHas({{ col }}, {{ key_expr }}), if(JSONType({{ col }}, {{ key_expr }}) = 'String', JSONExtractString({{ col }}, {{ key_expr }}), JSONExtractRaw({{ col }}, {{ key_expr }})), if(JSONHas({{ col }}, 'context', {{ key_expr }}), if(JSONType({{ col }}, 'context', {{ key_expr }}) = 'String', JSONExtractString({{ col }}, 'context', {{ key_expr }}), JSONExtractRaw({{ col }}, 'context', {{ key_expr }})), NULL)){% endmacro %}
{% macro default__json_prop_str(col, key_expr) %}coalesce(json_extract_string({{ col }}, '$.' || {{ key_expr }}), json_extract_string({{ col }}, '$.context.' || {{ key_expr }})){% endmacro %}

{% macro json_prop_num(col, key_expr) %}{{ return(adapter.dispatch('json_prop_num', 'aries_metrics')(col, key_expr)) }}{% endmacro %}
{% macro clickhouse__json_prop_num(col, key_expr) %}toFloat64OrNull({{ clickhouse__json_prop_str(col, key_expr) }}){% endmacro %}
{% macro default__json_prop_num(col, key_expr) %}TRY_CAST({{ default__json_prop_str(col, key_expr) }} AS DOUBLE){% endmacro %}

{#- Milliseconds since the epoch of a timestamp. DuckDB 2.0 cannot take epoch_ms of a
    TIMESTAMP(3) column directly, hence the cast. -#}
{% macro epoch_ms(ts) %}{{ return(adapter.dispatch('epoch_ms', 'aries_metrics')(ts)) }}{% endmacro %}
{% macro clickhouse__epoch_ms(ts) %}toUnixTimestamp64Milli({{ ts }}){% endmacro %}
{% macro default__epoch_ms(ts) %}epoch_ms(CAST({{ ts }} AS TIMESTAMP)){% endmacro %}

{#- The encounter an attempt belongs to: the value of the game's encounter_key (game_config) in
    the event, or the whole context JSON when the game sets none. -#}
{% macro encounter_of(props, context_key, encounter_key) %}case when {{ encounter_key }} is null then {{ context_key }} else coalesce({{ json_prop_str(props, encounter_key) }}, '(none)') end{% endmacro %}

{#- The n-th part (1-based) of a string split by a one-character delimiter; '' when absent. -#}
{% macro split_part(s, delim, n) %}{{ return(adapter.dispatch('split_part', 'aries_metrics')(s, delim, n)) }}{% endmacro %}
{% macro clickhouse__split_part(s, delim, n) %}arrayElement(splitByChar('{{ delim }}', {{ s }}), {{ n }}){% endmacro %}
{% macro default__split_part(s, delim, n) %}split_part({{ s }}, '{{ delim }}', {{ n }}){% endmacro %}

{#- Whole days from date a to date b (b - a). -#}
{% macro days_between(a, b) %}{{ return(adapter.dispatch('days_between', 'aries_metrics')(a, b)) }}{% endmacro %}
{% macro clickhouse__days_between(a, b) %}dateDiff('day', {{ a }}, {{ b }}){% endmacro %}
{% macro default__days_between(a, b) %}date_diff('day', {{ a }}, {{ b }}){% endmacro %}

{#- True when text h contains text n. -#}
{% macro contains_text(h, n) %}{{ return(adapter.dispatch('contains_text', 'aries_metrics')(h, n)) }}{% endmacro %}
{% macro clickhouse__contains_text(h, n) %}(position({{ h }}, {{ n }}) > 0){% endmacro %}
{% macro default__contains_text(h, n) %}(strpos({{ h }}, {{ n }}) > 0){% endmacro %}

{#- The n-th dot-separated part (1-based) of a version as a number: its leading digits, 0 when
    it has none ('2.10.0-debug' gives 2, 10, 0). -#}
{% macro version_part(v, n) %}{{ return(adapter.dispatch('version_part', 'aries_metrics')(v, n)) }}{% endmacro %}
{% macro clickhouse__version_part(v, n) %}toInt64OrZero(extract(arrayElement(splitByChar('.', ifNull({{ v }}, '')), {{ n }}), '^[0-9]+')){% endmacro %}
{% macro default__version_part(v, n) %}coalesce(try_cast(regexp_extract(split_part({{ v }}, '.', {{ n }}), '^[0-9]+') AS BIGINT), 0){% endmacro %}

{#- A number that orders versions as releases (major, minor, patch; suffixes ignored), so
    2.10.0 > 2.9.1 > 2.9. Minor and patch are capped at 9999. -#}
{% macro version_key(v) %}({{ version_part(v, 1) }} * 100000000 + least({{ version_part(v, 2) }}, 9999) * 10000 + least({{ version_part(v, 3) }}, 9999)){% endmacro %}

{#- The letters an encounter name starts with (adventure_1_2 -> adventure): its game mode. -#}
{% macro encounter_mode(s) %}{{ return(adapter.dispatch('encounter_mode', 'aries_metrics')(s)) }}{% endmacro %}
{% macro clickhouse__encounter_mode(s) %}coalesce(nullif(extract({{ s }}, '^[A-Za-z]+'), ''), '(none)'){% endmacro %}
{% macro default__encounter_mode(s) %}coalesce(nullif(regexp_extract({{ s }}, '^[A-Za-z]+'), ''), '(none)'){% endmacro %}

{#- The n-th (1-based) whole number in a text, 0 when absent. -#}
{% macro number_in(s, n) %}{{ return(adapter.dispatch('number_in', 'aries_metrics')(s, n)) }}{% endmacro %}
{% macro clickhouse__number_in(s, n) %}coalesce(toFloat64OrNull(arrayElement(extractAll({{ s }}, '[0-9]+'), {{ n }})), 0){% endmacro %}
{% macro default__number_in(s, n) %}coalesce(TRY_CAST(regexp_extract_all({{ s }}, '[0-9]+')[{{ n }}] AS DOUBLE), 0){% endmacro %}

{#- A one-way key for an install (16 hex digits), the same on both engines, for tables that need to
    count or follow players without showing their install id. -#}
{% macro player_key(app_id, install_id) %}{{ return(adapter.dispatch('player_key', 'aries_metrics')(app_id, install_id)) }}{% endmacro %}
{% macro clickhouse__player_key(app_id, install_id) %}substring(lower(hex(MD5(concat({{ app_id }}, ':', {{ install_id }})))), 1, 16){% endmacro %}
{% macro default__player_key(app_id, install_id) %}substring(md5(concat({{ app_id }}, ':', {{ install_id }})), 1, 16){% endmacro %}
