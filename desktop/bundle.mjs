/**
 * Assemble le serveur (server/index.ts et tout ce qu'il utilise) en un seul fichier pour l'application Windows.
 * Plus besoin d'embarquer node_modules : l'installateur ne contient que ce fichier, dist/ et le lanceur.
 *   npm run desktop:bundle
 */
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

await build({
  entryPoints: [path.join(root, 'server', 'index.ts')],
  outfile: path.join(root, 'desktop', 'server.bundle.cjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  // Modules natifs facultatifs (chargés seulement s'ils existent)
  external: ['pg-native', 'bufferutil', 'utf-8-validate'],
  // import.meta.url n'existe pas en CommonJS : on le reconstitue à partir du fichier
  banner: { js: "const __importMetaUrl = require('node:url').pathToFileURL(__filename).href;" },
  define: { 'import.meta.url': '__importMetaUrl' },
  legalComments: 'none',
  logLevel: 'warning',
});
console.log('✔ desktop/server.bundle.cjs');
