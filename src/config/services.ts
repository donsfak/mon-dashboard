export const systemData = {
  ip: "100.70.128.90",   // Tailscale VPN IP
};

export type ServiceConfig = {
  title: string;
  description: string;
  logo: string;        // official app icon in public/icons
  href: string;
  container: string;   // Docker container name used to derive live health
  updateKey?: string;  // key in /api/services/updates, when the backend checks this service
};

export const services: ServiceConfig[] = [
  { title: "Jellyfin",    description: "Streaming",         logo: '/icons/jellyfin.svg', href: `http://${systemData.ip}:8096`, container: "jellyfin",    updateKey: "jellyfin" },
  { title: "Jellyseerr",  description: "Demandes de médias", logo: '/icons/jellyseerr.svg', href: `http://${systemData.ip}:5055`, container: "jellyseerr" },
  { title: "Radarr",      description: "Films",             logo: '/icons/radarr.svg', href: `http://${systemData.ip}:7878`, container: "radarr",      updateKey: "radarr" },
  { title: "Sonarr",      description: "Séries",            logo: '/icons/sonarr.svg', href: `http://${systemData.ip}:8989`, container: "sonarr",      updateKey: "sonarr" },
  { title: "Prowlarr",    description: "Indexeurs",         logo: '/icons/prowlarr.svg', href: `http://${systemData.ip}:9696`, container: "prowlarr",    updateKey: "prowlarr" },
  { title: "RDT Client",  description: "Real-Debrid",       logo: '/icons/rdt-client.svg', href: `http://${systemData.ip}:6500`, container: "rdtclient" },
  { title: "qBittorrent", description: "Torrents",          logo: '/icons/qbittorrent.svg', href: `http://${systemData.ip}:8090`, container: "qbittorrent" },
  { title: "File Browser", description: "Fichiers",         logo: '/icons/filebrowser.svg', href: `http://${systemData.ip}:8081`, container: "filebrowser-quantum" },
];
