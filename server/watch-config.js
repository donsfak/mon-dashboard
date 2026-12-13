// Tech watch configuration — themes, RSS/Atom feeds and the stack to follow.
// Add a feed or a project here; server/watch.js does the rest.

export const THEMES = [
  { id: 'data-ia',       label: 'Data & IA' },
  { id: 'devops',        label: 'DevOps & auto-hébergement' },
  { id: 'cloud',         label: 'Cloud' },
  { id: 'web',           label: 'Web & JavaScript' },
  { id: 'mobile',        label: 'Mobile' },
  { id: 'securite',      label: 'Sécurité' },
  { id: 'blockchain',    label: 'Blockchain & crypto' },
  { id: 'cryptographie', label: 'Cryptographie' },
];

// Feeds with a fixed theme. `theme: null` = general news, classified by keywords.
export const FEEDS = [
  { id: 'hf-blog',       label: 'Hugging Face',        theme: 'data-ia',       url: 'https://huggingface.co/blog/feed.xml' },
  { id: 'devto-ml',      label: 'DEV · Machine learning', theme: 'data-ia',    url: 'https://dev.to/feed/tag/machinelearning' },
  { id: 'newstack',      label: 'The New Stack',       theme: 'devops',        url: 'https://thenewstack.io/feed/' },
  { id: 'selfhst',       label: 'selfh.st',            theme: 'devops',        url: 'https://selfh.st/rss/' },
  { id: 'devto-devops',  label: 'DEV · DevOps',        theme: 'devops',        url: 'https://dev.to/feed/tag/devops' },
  { id: 'aws',           label: 'AWS News',            theme: 'cloud',         url: 'https://aws.amazon.com/blogs/aws/feed/' },
  { id: 'gcloud',        label: 'Google Cloud',        theme: 'cloud',         url: 'https://cloudblog.withgoogle.com/rss/' },
  { id: 'cloudflare',    label: 'Cloudflare',          theme: 'cloud',         url: 'https://blog.cloudflare.com/rss/' },
  { id: 'devto-js',      label: 'DEV · JavaScript',    theme: 'web',           url: 'https://dev.to/feed/tag/javascript' },
  { id: 'devto-react',   label: 'DEV · React',         theme: 'web',           url: 'https://dev.to/feed/tag/react' },
  { id: 'android',       label: 'Android Developers',  theme: 'mobile',        url: 'https://android-developers.googleblog.com/feeds/posts/default' },
  { id: 'devto-flutter', label: 'DEV · Flutter',       theme: 'mobile',        url: 'https://dev.to/feed/tag/flutter' },
  { id: 'thn',           label: 'The Hacker News',     theme: 'securite',      url: 'https://feeds.feedburner.com/TheHackersNews' },
  { id: 'bleeping',      label: 'BleepingComputer',    theme: 'securite',      url: 'https://www.bleepingcomputer.com/feed/' },
  { id: 'certfr',        label: 'CERT-FR',             theme: 'securite',      url: 'https://www.cert.ssi.gouv.fr/feed/' },
  { id: 'coindesk',      label: 'CoinDesk',            theme: 'blockchain',    url: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
  { id: 'cointelegraph', label: 'Cointelegraph',       theme: 'blockchain',    url: 'https://cointelegraph.com/rss' },
  { id: 'journalducoin', label: 'Journal du Coin',     theme: 'blockchain',    url: 'https://journalducoin.com/feed/' },
  { id: 'schneier',      label: 'Schneier on Security', theme: 'cryptographie', url: 'https://www.schneier.com/feed/atom/' },
  { id: 'iacr',          label: 'IACR ePrint',         theme: 'cryptographie', url: 'https://eprint.iacr.org/rss/rss.xml' },
  { id: 'jdh',           label: 'Journal du Hacker',   theme: null,            url: 'https://www.journalduhacker.net/rss' },
  { id: 'korben',        label: 'Korben',              theme: null,            url: 'https://korben.info/feed' },
];

// Keyword rules for general sources (Hacker News, GitHub trending, French news)
export const THEME_KEYWORDS = {
  'data-ia':       /\b(ai|a\.i\.|ia|llms?|gpt|claude|gemini|mistral|llama|machine[- ]learning|deep[- ]learning|neural|pytorch|tensorflow|dataset|data science|diffusion|transformers?|agents?|rag|embeddings?)\b/i,
  'devops':        /\b(docker|kubernetes|k8s|devops|self[- ]?host(ed|ing)?|homelab|terraform|ansible|ci\/cd|github actions|linux|nginx|proxmox|observability)\b/i,
  'cloud':         /\b(aws|azure|gcp|google cloud|cloudflare|serverless|lambda|s3|cloud)\b/i,
  'web':           /\b(javascript|typescript|react|next\.?js|vue|svelte|angular|css|html|node\.?js|deno|bun|vite|webassembly|wasm|browser|frontend|web)\b/i,
  'mobile':        /\b(android|ios|flutter|dart|kotlin|swift|react native|mobile)\b/i,
  'securite':      /\b(security|sécurité|vulnerab\w*|cve-\d+|exploit\w*|malware|ransomware|breach|hack(ed|ers?)?|phishing|zero[- ]day|backdoor|faille)\b/i,
  'blockchain':    /\b(bitcoin|btc|ethereum|eth|crypto(currency|currencies|monnaies?)?|blockchain|defi|nft|solana|web3|stablecoins?)\b/i,
  'cryptographie': /\b(cryptograph\w*|encryption|chiffrement|post[- ]quantum|pqc|tls|ciphers?|zero[- ]knowledge|zk-?\w*|elliptic|rsa|aes|homomorphic)\b/i,
};

// Projects whose latest stable release is followed in "Ma stack".
// `tag` filters release tags in monorepos (default: tags starting with a version number).
export const STACK = [
  { name: 'React',          logo: 'react',      github: 'facebook/react' },
  { name: 'Vite',           logo: 'vite',       github: 'vitejs/vite', tag: /^v\d/ },
  { name: 'Node.js',        logo: 'nodejs',     github: 'nodejs/node' },
  { name: 'TypeScript',     logo: 'typescript', github: 'microsoft/TypeScript' },
  { name: 'Tailwind CSS',   logo: 'tailwind',   github: 'tailwindlabs/tailwindcss' },
  { name: 'Express',        logo: 'express',    github: 'expressjs/express' },
  { name: 'Python',         logo: 'python',     endoflife: 'python' },
  { name: 'pandas',         logo: 'pandas',     github: 'pandas-dev/pandas' },
  { name: 'PyTorch',        logo: 'pytorch',    github: 'pytorch/pytorch' },
  { name: 'JupyterLab',     logo: 'jupyter',    github: 'jupyterlab/jupyterlab' },
  { name: 'Docker Engine',  logo: 'docker',     github: 'moby/moby', tag: /^docker-v\d/ },
  { name: 'Docker Compose', logo: 'docker',     github: 'docker/compose' },
  { name: 'VS Code',        logo: 'vscode',     github: 'microsoft/vscode' },
  { name: 'Flutter',        logo: 'flutter',    flutter: true },
  { name: 'Kotlin',         logo: 'kotlin',     github: 'JetBrains/kotlin' },
  { name: 'Jellyfin',       logo: 'jellyfin',   github: 'jellyfin/jellyfin' },
  { name: 'Tailscale',      logo: 'tailscale',  github: 'tailscale/tailscale' },
  { name: 'Portainer',      logo: 'portainer',  github: 'portainer/portainer' },
];
