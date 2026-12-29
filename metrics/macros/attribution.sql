{#- One lower-case name per ad network, for install attribution and ad spend alike, so installs
    and spend of the same network meet (metrics-layer: network names are normalized). Meta's
    default Play referrer (apps.facebook.com, apps.instagram.com, apps.whatsapp.com), its web hosts, short names and
    MMP labels are all 'facebook', the network fetch_ad_spend writes for Meta spend. Any other
    network is only lower-cased. NULL stays NULL. -#}
{% macro normalize_network(expr) %}
case
    when lower(trim({{ expr }})) in (
        'apps.facebook.com', 'apps.instagram.com', 'm.facebook.com', 'l.facebook.com', 'facebook.com',
        'www.facebook.com', 'instagram.com', 'www.instagram.com', 'l.instagram.com', 'apps.whatsapp.com', 'facebook',
        'instagram', 'fb', 'ig', 'meta', 'meta ads', 'facebook ads', 'facebook installs', 'instagram installs'
    ) then 'facebook'
    else lower(trim({{ expr }}))
end
{%- endmacro %}

{#- The network's own app the install came from, for networks that report it: Meta's Play referrer
    says facebook, instagram or whatsapp, which normalize_network merges into one network. NULL
    when the network does not say (an MMP label such as 'meta', or any other network). -#}
{% macro network_app(expr) %}
case
    when lower(trim({{ expr }})) in ('apps.instagram.com', 'instagram.com', 'www.instagram.com', 'l.instagram.com', 'instagram', 'ig', 'instagram installs') then 'instagram'
    when lower(trim({{ expr }})) in ('apps.facebook.com', 'm.facebook.com', 'l.facebook.com', 'facebook.com', 'www.facebook.com') then 'facebook'
    when lower(trim({{ expr }})) = 'apps.whatsapp.com' then 'whatsapp'
end
{%- endmacro %}
