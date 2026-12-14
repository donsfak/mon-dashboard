import { MotionConfig } from 'framer-motion';
import { AuthGate } from './auth/AuthGate';
import { DashboardDataProvider } from './data/DashboardDataProvider';
import { useLiveServices } from './data/derive';
import { CommandBar } from './components/layout/CommandBar';
import { Section } from './components/layout/Section';
import { HeroTile } from './components/widgets/HeroTile';
import { WeatherTile } from './components/widgets/WeatherTile';
import { SystemTile } from './components/widgets/SystemTile';
import { AlertsTile } from './components/widgets/AlertsTile';
import { NetworkTile } from './components/widgets/NetworkTile';
import { InboxTile } from './components/widgets/InboxTile';
import { CalendarTile } from './components/widgets/CalendarTile';
import { ContinueWatching, RecentlyAdded, RecentRequests } from './components/widgets/MediaRails';
import { ServicesGrid } from './components/widgets/ServicesGrid';
import { DockerTile, PlatformTile, TailscaleTile } from './components/widgets/InfraTiles';
import { NowPlayingTile, RecentTracksTile } from './components/widgets/MusicTiles';
import { ToolsGrid } from './components/widgets/ToolsGrid';
import { WatchRefresh, WatchSection } from './components/widgets/WatchSection';

// Layout lives here; widgets only know their content and take a className for placement.
function Dashboard() {
  const live = useLiveServices();
  const runningServices = live.filter((s) => s.health === 'running').length;

  return (
    <div className="min-h-screen">
      <a href="#apercu" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-white focus:px-3 focus:py-2 focus:text-sm focus:text-slate-900">
        Aller au contenu
      </a>
      <CommandBar />

      <div className="lg:pl-72">
        <main className="mx-auto max-w-[1360px] space-y-20 px-4 pb-20 pt-8 sm:px-6 lg:px-10 lg:pt-10">
          {/* Bento overview — rows are paired so neighbouring tiles share a height:
              xl: hero 8 + météo 4 · ressources 8 + alertes 4 · connexion / mails / calendrier 4 each */}
          <Section id="apercu" eyebrow="Tableau de bord" title="Aperçu">
            <div className="grid grid-cols-1 gap-5 md:grid-cols-6 xl:grid-cols-12">
              <HeroTile     className="md:col-span-6 xl:col-span-8" />
              <WeatherTile  className="md:col-span-3 xl:col-span-4" />
              <AlertsTile   className="md:col-span-3 xl:order-last xl:col-span-4" />
              <SystemTile   className="md:col-span-6 xl:col-span-8" />
              <NetworkTile  className="md:col-span-3 xl:order-last xl:col-span-4" />
              <InboxTile    className="md:col-span-3 xl:order-last xl:col-span-4" />
              <CalendarTile className="md:col-span-6 xl:order-last xl:col-span-4" />
            </div>
          </Section>

          <Section id="medias" eyebrow="Jellyfin · Jellyseerr" title="Médias">
            <div className="space-y-5">
              <ContinueWatching />
              <div className="grid grid-cols-1 gap-5 2xl:grid-cols-2">
                <RecentlyAdded />
                <RecentRequests />
              </div>
            </div>
          </Section>

          <Section id="musique" eyebrow="Spotify" title="Musique">
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
              <NowPlayingTile className="xl:col-span-7" />
              <RecentTracksTile className="xl:col-span-5" />
            </div>
          </Section>

          <Section
            id="services"
            eyebrow="Stack multimédia"
            title="Services"
            aside={<span className="tabular-nums">{runningServices}/{live.length} actifs</span>}
          >
            <ServicesGrid />
          </Section>

          <Section
            id="outils"
            eyebrow="Au quotidien"
            title="Outils"
            aside="S’ouvrent sur le PC serveur"
          >
            <ToolsGrid />
          </Section>

          <Section id="veille" eyebrow="Veille technologique" title="Veille" aside={<WatchRefresh />}>
            <WatchSection />
          </Section>

          <Section id="infra" eyebrow="Serveur · Réseau" title="Infrastructure">
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
              <DockerTile className="xl:col-span-7 xl:row-span-2" />
              <PlatformTile className="xl:col-span-5" />
              <TailscaleTile className="xl:col-span-5" />
            </div>
          </Section>
        </main>

        <footer className="mx-auto max-w-[1360px] px-4 pb-8 sm:px-6 lg:px-10">
          <p className="border-t border-white/[0.06] pt-6 text-center text-xs text-slate-500">
            MEDIAHUB · données actualisées en direct · mise en pause quand l'onglet est masqué
          </p>
        </footer>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <AuthGate>
        <DashboardDataProvider>
          <Dashboard />
        </DashboardDataProvider>
      </AuthGate>
    </MotionConfig>
  );
}
