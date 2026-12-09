import { Film, Tv, Download, Search, MonitorPlay, Play, Magnet } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export const systemData = {
  ip: "100.70.128.90",   // Tailscale VPN IP
};

export type ServiceConfig = {
  title: string;
  description: string;
  icon: LucideIcon;
  href: string;
  container: string;   // Docker container name used to derive live health
  updateKey?: string;  // key in /api/services/updates, when the backend checks this service
};

export const services: ServiceConfig[] = [
  { title: "Jellyfin",    description: "Streaming",         icon: Play,        href: `http://${systemData.ip}:8096`, container: "jellyfin",    updateKey: "jellyfin" },
  { title: "Jellyseerr",  description: "Demandes de médias", icon: MonitorPlay, href: `http://${systemData.ip}:5055`, container: "jellyseerr" },
  { title: "Radarr",      description: "Films",             icon: Film,        href: `http://${systemData.ip}:7878`, container: "radarr",      updateKey: "radarr" },
  { title: "Sonarr",      description: "Séries",            icon: Tv,          href: `http://${systemData.ip}:8989`, container: "sonarr",      updateKey: "sonarr" },
  { title: "Prowlarr",    description: "Indexeurs",         icon: Search,      href: `http://${systemData.ip}:9696`, container: "prowlarr",    updateKey: "prowlarr" },
  { title: "RDT Client",  description: "Real-Debrid",       icon: Download,    href: `http://${systemData.ip}:6500`, container: "rdtclient" },
  { title: "qBittorrent", description: "Torrents",          icon: Magnet,      href: `http://0.0.0.0:8090`,          container: "qbittorrent" },
];
