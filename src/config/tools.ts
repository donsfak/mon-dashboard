import { Code2, NotebookPen, Braces, Coffee, Smartphone, Gem } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Accent } from '../components/ui/Tile';

// Daily desktop tools. Each opens on the server PC through the MEDIAHUB launcher
// (host/launcher): the browser hands mediahub://<id> to it, and only the ids
// handled in host/launcher/mediahub-open can run.
export type ToolConfig = {
  id: string;
  title: string;
  description: string;
  icon: LucideIcon;
  accent: Accent;
  detail?: string;     // extra line shown on featured tiles
  featured?: boolean;  // wide tile
};

export const tools: ToolConfig[] = [
  { id: 'vscode',         title: 'VS Code',        description: 'Éditeur de code',              icon: Code2,       accent: 'cyan',    featured: true, detail: 'Rouvre ton dernier espace de travail' },
  { id: 'jupyter',        title: 'Jupyter',        description: 'Notebooks Python',            icon: NotebookPen, accent: 'orange',  featured: true, detail: 'Active projet_data et ouvre la page d’accueil' },
  { id: 'pycharm',        title: 'PyCharm',        description: 'IDE Python',                  icon: Braces,      accent: 'emerald' },
  { id: 'intellij',       title: 'IntelliJ IDEA',  description: 'IDE Java / Kotlin',           icon: Coffee,      accent: 'violet' },
  { id: 'android-studio', title: 'Android Studio', description: 'Applications mobiles',        icon: Smartphone,  accent: 'emerald' },
  { id: 'obsidian',       title: 'Obsidian',       description: 'Notes',                       icon: Gem,         accent: 'violet' },
];

export const launcherHref = (id: string) => `mediahub://${id}`;
