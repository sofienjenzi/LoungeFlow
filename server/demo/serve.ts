/**
 * Démo complète : serveur de l'application sur l'historique de démonstration + service de prévisions.
 *
 *   npm run demo:seed   (une fois : génère server-data-demo)
 *   npm run demo        (application sur http://localhost:3000, prévisions incluses)
 *   npm run demo -- --no-ml   (sans le service Python)
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
process.env.DATA_DIR ??= path.join(ROOT, 'server-data-demo');
process.env.ML_URL ??= 'http://127.0.0.1:8000';
// La démo n'écrit jamais dans la vraie base PostgreSQL (DEMO_DATABASE_URL pour une base de démonstration dédiée)
process.env.DATABASE_URL = process.env.DEMO_DATABASE_URL ?? '';

if (!fs.existsSync(path.join(process.env.DATA_DIR, 'state.json'))) {
  console.error('✘ Pas d’historique de démonstration. Lancez d’abord : npm run demo:seed');
  process.exit(1);
}

/** Python disponible sur ce poste (python3 sous Linux/macOS, python sous Windows) */
function findPython() {
  for (const cmd of [process.env.PYTHON, 'python3', 'python'].filter(Boolean) as string[]) {
    const r = spawnSync(cmd, ['-c', 'import lightgbm, fastapi, uvicorn'], { stdio: 'ignore' });
    if (r.status === 0) return cmd;
  }
  return null;
}

let ml: ChildProcess | null = null;
if (!process.argv.includes('--no-ml')) {
  const python = findPython();
  if (!python) {
    console.log('⚠ Prévisions désactivées : Python et les dépendances ne sont pas installés (pip install -r ml/requirements.txt).');
  } else {
    const port = new URL(process.env.ML_URL).port || '8000';
    ml = spawn(python, ['-m', 'uvicorn', 'loungeflow_ml.api:app', '--host', '127.0.0.1', '--port', port, '--log-level', 'warning'], {
      cwd: path.join(ROOT, 'ml'),
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      stdio: 'inherit',
    });
    console.log(`🧠 Service de prévisions démarré (${process.env.ML_URL})`);
    const stop = () => ml?.kill();
    process.on('exit', stop);
  }
}

await import('../index.ts');
