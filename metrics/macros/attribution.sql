{#- One lower-case name per ad network, for install attribution and ad spend alike, so installs
    and spend of the same network meet (metrics-layer: network names are normalized). Meta's
    default Play referrer (apps.facebook.com, apps.instagram.com), its web hosts, short names and
    MMP labels are all 'facebook', the network fetch_ad_spend writes for Meta spend. Any other
    network is only lower-cased. NULL stays NULL. -#}
{% macro normalize_network(expr) %}
case
    when lower(trim({{ expr }})) in (
        'apps.facebook.com', 'apps.instagram.com', 'm.facebook.com', 'l.facebook.com', 'facebook.com',
        'www.facebook.com', 'instagram.com', 'www.instagram.com', 'l.instagram.com', 'facebook',
        'instagram', 'fb', 'ig', 'meta', 'meta ads', 'facebook ads', 'facebook installs', 'instagram installs'
    ) then 'facebook'
    else lower(trim({{ expr }}))
end
{%- endmacro %}
