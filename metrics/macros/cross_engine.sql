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
