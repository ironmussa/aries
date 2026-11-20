-- No stored event lacks server_ts.
{{ config(severity='warn') }}
select event_id from {{ source('aries', 'events') }}
where server_ts is null
