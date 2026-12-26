#!/bin/sh






set -eu
out="${REAL_IP_CONF:-/etc/nginx/real-ip.conf}"
: >"$out"
for ip in $(printf '%s' "${WEB_TRUSTED_PROXIES:-}" | tr ',' ' '); do
    case "$ip" in
        *[!0-9A-Fa-f.:/]*) echo "real-ip.sh: 跳过不像 IP / 网段的值 $ip" >&2 ;;
        *) echo "set_real_ip_from $ip;" >>"$out" ;;
    esac
done
if [ -s "$out" ]; then
    echo "real_ip_header X-Forwarded-For;" >>"$out"
fi
