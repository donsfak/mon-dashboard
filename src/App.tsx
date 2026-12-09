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

      <main className="mx-auto max-w-[1400px] space-y-16 px-4 pb-20 pt-8 sm:px-6 lg:px-8">
        {/* Bento overview: 12 columns on desktop, 6 on tablet, stacked on phones */}
        <Section id="apercu" eyebrow="Tableau de bord" title="Aperçu">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-6 lg:grid-cols-12">
            <HeroTile     className="md:col-span-6 lg:col-span-5 lg:row-span-2" />
            <WeatherTile  className="md:col-span-3 lg:col-span-3" />
            <SystemTile   className="md:col-span-3 lg:col-span-4" />
            <AlertsTile   className="md:col-span-6 lg:col-span-7" />
            <NetworkTile  className="md:col-span-3 lg:col-span-4" />
            <InboxTile    className="md:col-span-3 lg:col-span-4" />
            <CalendarTile className="md:col-span-6 lg:col-span-4" />
          </div>
        </Section>

        <Section id="medias" eyebrow="Jellyfin · Jellyseerr" title="Médias">
          <div className="space-y-4">
            <ContinueWatching />
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <RecentlyAdded />
              <RecentRequests />
            </div>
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

        <Section id="infra" eyebrow="Serveur · Réseau" title="Infrastructure">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <DockerTile className="lg:col-span-7 lg:row-span-2" />
            <PlatformTile className="lg:col-span-5" />
            <TailscaleTile className="lg:col-span-5" />
          </div>
        </Section>
      </main>

      <footer className="border-t border-white/[0.06] py-6 text-center text-xs text-slate-600">
        MEDIAHUB · données actualisées en direct · mise en pause quand l'onglet est masqué
      </footer>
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
