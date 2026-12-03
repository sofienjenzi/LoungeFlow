/**
 * Démo complète : serveur de l'application sur l'historique de démonstration.
 *
 *   npm run demo:seed   (une fois : génère server-data-demo)
 *   npm run demo        (application sur http://localhost:3000)
 *
 * Les prévisions s'activent comme dans la vraie application : écran Prévisions › « Activer les prévisions »
 * (le choix est retenu dans server-data-demo, et Python/les modules sont partagés avec les vraies données).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
process.env.DATA_DIR ??= path.join(ROOT, 'server-data-demo');
// La démo n'écrit jamais dans la vraie base PostgreSQL (DEMO_DATABASE_URL pour une base de démonstration dédiée)
process.env.DATABASE_URL = process.env.DEMO_DATABASE_URL ?? '';

if (!fs.existsSync(path.join(process.env.DATA_DIR, 'state.json'))) {
  console.error('✘ Pas d’historique de démonstration. Lancez d’abord : npm run demo:seed');
  process.exit(1);
}

await import('../index.ts');
