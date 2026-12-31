#!/bin/sh
# MEDIAHUB — LAN firewall for Docker-published ports
#
# Docker publishes container ports *past* ufw: any device on the LAN can reach
# Portainer, the *arr apps, qBittorrent's WebUI… This script hooks the
# DOCKER-USER chain (which Docker never overrides) and drops new connections
# that arrive on the LAN interfaces, except for an explicit allowlist.
#
# IPv6 takes another path: the containers only have IPv4, so Docker's userland
# proxy accepts IPv6 connections on the host itself — INPUT chain, never
# DOCKER-USER. There, a published port looks like any host service, so what
# stays open is listed the other way round: the host's own services, and no
# container port. An IPv6 address can be reached from the Internet if the router
# lets it through, unlike the LAN's IPv4 ones; LAN devices use IPv4.
#
# Not affected: Tailscale (tailscale0), access from the host itself, traffic
# between containers, containers' outgoing connections and their replies and,
# over IPv4, host-network containers and host services such as SSH.
#
# Usage: lan-firewall.sh apply | remove | status
# Settings (env or /etc/default/mediahub-lan-firewall):
#   LAN_IFACES   interfaces facing the LAN          (default: "eno1 wlp4s0")
#   ALLOW_PORTS  host ports still open to the LAN   (default: "8096 5055 6881")
#   ALLOW_PORTS6 the same over IPv6                 (default: "22 546 5353 41641")

set -eu

CHAIN="MEDIAHUB-LAN"
LAN_IFACES="${LAN_IFACES:-eno1 wlp4s0}"
# 8096 Jellyfin and 5055 Jellyseerr (TVs / phones on the LAN), 6881 BitTorrent peers
ALLOW_PORTS="${ALLOW_PORTS:-8096 5055 6881}"
# 22 SSH, 546 DHCPv6 replies, 5353 mDNS, 41641 Tailscale's direct connections
ALLOW_PORTS6="${ALLOW_PORTS6-22 546 5353 41641}"
IPT="${IPT:-iptables}"
IP6T="${IP6T:-ip6tables}"

# Every function below takes the command first: $IPT (IPv4) or $IP6T (IPv6)

# remove_jumps <command> <hooked chain>...
remove_jumps() {
  ipt="$1"; shift
  for hook in "$@"; do
    for iface in $LAN_IFACES; do
      while $ipt -D "$hook" -i "$iface" -j "$CHAIN" 2>/dev/null; do :; done
    done
  done
}

# apply_rules <command> <open ports> <chain to hook>...
apply_rules() {
  ipt="$1"; ports="$2"; shift 2
  # Docker creates DOCKER-USER at startup; create it too in case we run first
  $ipt -N DOCKER-USER 2>/dev/null || true
  $ipt -N "$CHAIN" 2>/dev/null || true
  $ipt -F "$CHAIN"

  # Replies to connections the containers (over IPv6: the host too) opened themselves
  $ipt -A "$CHAIN" -m conntrack --ctstate RELATED,ESTABLISHED -j RETURN
  # IPv6 stops working without ICMPv6 (neighbour discovery, router announcements)
  if [ "$ipt" = "$IP6T" ]; then
    $ipt -A "$CHAIN" -p ipv6-icmp -j RETURN
  fi
  # Allowlisted host ports (matched on the port before Docker's DNAT)
  for port in $ports; do
    for proto in tcp udp; do
      $ipt -A "$CHAIN" -p "$proto" -m conntrack --ctorigdstport "$port" --ctdir ORIGINAL -j RETURN
    done
  done
  # Everything else coming from the LAN: log (rate-limited) and drop
  $ipt -A "$CHAIN" -m limit --limit 6/min -j LOG --log-prefix "[mediahub-lan] drop: " --log-level 4
  $ipt -A "$CHAIN" -j DROP

  remove_jumps "$ipt" "$@"
  for hook in "$@"; do
    for iface in $LAN_IFACES; do
      $ipt -I "$hook" 1 -i "$iface" -j "$CHAIN"
    done
  done
}

apply() {
  apply_rules "$IPT" "$ALLOW_PORTS" DOCKER-USER
  # DOCKER-USER as well, for the day a Docker network has IPv6 enabled
  apply_rules "$IP6T" "$ALLOW_PORTS6" INPUT DOCKER-USER
  echo "LAN firewall applied on: $LAN_IFACES — open ports: IPv4 $ALLOW_PORTS, IPv6 ${ALLOW_PORTS6:-none}"
}

remove() {
  remove_jumps "$IPT" DOCKER-USER
  remove_jumps "$IP6T" INPUT DOCKER-USER
  for ipt in "$IPT" "$IP6T"; do
    $ipt -F "$CHAIN" 2>/dev/null || true
    $ipt -X "$CHAIN" 2>/dev/null || true
  done
  echo "LAN firewall removed"
}

# show <command> <hooked chain>...
show() {
  ipt="$1"; shift
  for hook in "$@"; do
    $ipt -S "$hook" 2>/dev/null | grep -- "-j $CHAIN" || echo "not hooked into $hook"
  done
  $ipt -L "$CHAIN" -n -v 2>/dev/null || echo "chain $CHAIN does not exist"
}

status() {
  echo "== IPv4"
  show "$IPT" DOCKER-USER
  echo "== IPv6"
  show "$IP6T" INPUT DOCKER-USER
}

case "${1:-}" in
  apply)  apply ;;
  remove) remove ;;
  status) status ;;
  *) echo "Usage: $0 apply | remove | status" >&2; exit 1 ;;
esac
