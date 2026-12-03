import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin, ResolvedConfig } from 'vite';

/** Inutiles hors ligne : .woff (les navigateurs prennent les .woff2), cartes de source, le service worker lui-même */
const SKIP = /\.(woff|map)$|^sw\.js$/;

/**
 * Mode hors ligne : après `vite build`, écrit dist/sw.js avec la liste des fichiers de l'application
 * (pages, scripts, styles, polices, photos) et une version calculée sur leur contenu.
 * Chaque build qui change un fichier change la version : les tablettes installent la nouvelle au prochain contact.
 */
export function offlineServiceWorker(): Plugin {
  let config: ResolvedConfig;
  return {
    name: 'da-coffee-offline',
    apply: 'build',
    configResolved(resolved) {
      config = resolved;
    },
    closeBundle() {
      const outDir = path.resolve(config.root, config.build.outDir);
      const files = (fs.readdirSync(outDir, { recursive: true }) as string[])
        .map((f) => f.split(path.sep).join('/'))
        .filter((f) => !SKIP.test(f) && fs.statSync(path.join(outDir, f)).isFile())
        .sort();
      const hash = createHash('sha256');
      for (const f of files) hash.update(f).update(fs.readFileSync(path.join(outDir, f)));
      const version = hash.digest('hex').slice(0, 12);
      const template = fs.readFileSync(fileURLToPath(new URL('./sw.js', import.meta.url)), 'utf8');
      const sw = template
        .replace("'__VERSION__'", JSON.stringify(version))
        .replace('__FILES__', JSON.stringify(files.map((f) => `/${f}`)));
      fs.writeFileSync(path.join(outDir, 'sw.js'), sw);
      config.logger.info(`Hors ligne : ${files.length} fichiers enregistrés sur les tablettes (version ${version})`);
    },
  };
}
