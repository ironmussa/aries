-- Retention values are between 0 and 1.
{{ config(severity='warn') }}
select * from {{ ref('retention') }}
where retention < 0 or retention > 1
