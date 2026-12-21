-- Blended paid acquisition per day: all spend against all new installs and their realized D7/D30
-- revenue, attributed or not. It needs no campaign matching, so it is the first number to read.
-- Blended CPI = spend / installs. Blended ROAS Dn = revenue of the day's cohort through day n / spend.
with spend as (
    select app_id, spend_date, sum(spend_usd) as total_spend, sum(network_installs) as total_network_installs
    from {{ ref('stg_ad_spend') }}
    group by app_id, spend_date
),
cohorts_by_day as (
    select app_id, cohort_date, day_n, sum(cohort_size) as cohort_installs,
           sum(revenue_per_install * cohort_size) as cohort_revenue
    from {{ ref('cohort_revenue') }}
    group by app_id, cohort_date, day_n
),
cohorts as (
    select app_id, cohort_date, max(cohort_installs) as cohort_installs,
           max(case when day_n = 7 then cohort_revenue end) as cohort_revenue_d7,
           max(case when day_n = 30 then cohort_revenue end) as cohort_revenue_d30
    from cohorts_by_day
    group by app_id, cohort_date
)
select
    s.app_id as app_id,
    s.spend_date as spend_date,
    s.total_spend as spend_usd,
    s.total_network_installs as network_installs,
    coalesce(c.cohort_installs, 0) as installs,
    c.cohort_revenue_d7 as revenue_d7,
    c.cohort_revenue_d30 as revenue_d30,
    {{ refreshed_at() }} as refreshed_at
from spend s
left join cohorts c on c.app_id = s.app_id and c.cohort_date = s.spend_date
