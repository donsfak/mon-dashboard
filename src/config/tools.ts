// Daily desktop tools. Each opens on the server PC through the MEDIAHUB launcher
// (host/launcher): the browser hands mediahub://<id> to it, and only the ids
// handled in host/launcher/mediahub-open can run.
export type ToolConfig = {
  id: string;
  title: string;
  description: string;
  logo: string;        // official app icon in public/icons
  detail?: string;     // extra line shown on featured tiles
  featured?: boolean;  // wide tile
};

export const tools: ToolConfig[] = [
  { id: 'vscode',         title: 'VS Code',        description: 'Éditeur de code',      logo: '/icons/vscode.svg',         featured: true, detail: 'Rouvre ton dernier espace de travail' },
  { id: 'jupyter',        title: 'Jupyter',        description: 'Notebooks Python',     logo: '/icons/jupyter.svg',        featured: true, detail: 'Active projet_data et ouvre la page d’accueil' },
  { id: 'pycharm',        title: 'PyCharm',        description: 'IDE Python',           logo: '/icons/pycharm.svg' },
  { id: 'intellij',       title: 'IntelliJ IDEA',  description: 'IDE Java / Kotlin',    logo: '/icons/intellij.svg' },
  { id: 'android-studio', title: 'Android Studio', description: 'Applications mobiles', logo: '/icons/android-studio.svg' },
  { id: 'obsidian',       title: 'Obsidian',       description: 'Notes',                logo: '/icons/obsidian.svg' },
];

export const launcherHref = (id: string) => `mediahub://${id}`;
