#!/bin/sh
# MEDIAHUB — LAN firewall for Docker-published ports
#
# Docker publishes container ports *past* ufw: any device on the LAN can reach
# Portainer, the *arr apps, qBittorrent's WebUI… This script hooks the
# DOCKER-USER chain (which Docker never overrides) and drops new connections
# that arrive on the LAN interfaces, except for an explicit allowlist.
#
# Not affected: Tailscale (tailscale0), access from the host itself, traffic
# between containers, containers' outgoing connections and their replies,
# host-network containers (e.g. AdGuard) and host services such as SSH.
#
# Usage: lan-firewall.sh apply | remove | status
# Settings (env or /etc/default/mediahub-lan-firewall):
#   LAN_IFACES   interfaces facing the LAN          (default: "eno1 wlp4s0")
#   ALLOW_PORTS  host ports still open to the LAN   (default: "8096 5055 6881")

set -eu

CHAIN="MEDIAHUB-LAN"
LAN_IFACES="${LAN_IFACES:-eno1 wlp4s0}"
# 8096 Jellyfin and 5055 Jellyseerr (TVs / phones on the LAN), 6881 BitTorrent peers
ALLOW_PORTS="${ALLOW_PORTS:-8096 5055 6881}"
IPT="${IPT:-iptables}"

remove_jumps() {
  for iface in $LAN_IFACES; do
    while $IPT -D DOCKER-USER -i "$iface" -j "$CHAIN" 2>/dev/null; do :; done
  done
}

apply() {
  # Docker creates DOCKER-USER at startup; create it too in case we run first
  $IPT -N DOCKER-USER 2>/dev/null || true
  $IPT -N "$CHAIN" 2>/dev/null || true
  $IPT -F "$CHAIN"

  # Replies to connections the containers opened themselves
  $IPT -A "$CHAIN" -m conntrack --ctstate RELATED,ESTABLISHED -j RETURN
  # Allowlisted host ports (matched on the port before Docker's DNAT)
  for port in $ALLOW_PORTS; do
    for proto in tcp udp; do
      $IPT -A "$CHAIN" -p "$proto" -m conntrack --ctorigdstport "$port" --ctdir ORIGINAL -j RETURN
    done
  done
  # Everything else coming from the LAN: log (rate-limited) and drop
  $IPT -A "$CHAIN" -m limit --limit 6/min -j LOG --log-prefix "[mediahub-lan] drop: " --log-level 4
  $IPT -A "$CHAIN" -j DROP

  remove_jumps
  for iface in $LAN_IFACES; do
    $IPT -I DOCKER-USER 1 -i "$iface" -j "$CHAIN"
  done
  echo "LAN firewall applied on: $LAN_IFACES — open ports: $ALLOW_PORTS"
}

remove() {
  remove_jumps
  $IPT -F "$CHAIN" 2>/dev/null || true
  $IPT -X "$CHAIN" 2>/dev/null || true
  echo "LAN firewall removed"
}

status() {
  $IPT -S DOCKER-USER 2>/dev/null | grep -- "-j $CHAIN" || echo "not hooked into DOCKER-USER"
  $IPT -L "$CHAIN" -n -v 2>/dev/null || echo "chain $CHAIN does not exist"
}

case "${1:-}" in
  apply)  apply ;;
  remove) remove ;;
  status) status ;;
  *) echo "Usage: $0 apply | remove | status" >&2; exit 1 ;;
esac
