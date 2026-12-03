/**
 * Service de prévisions géré par l'application : rien à taper, ni PowerShell ni pip.
 *
 * Le gérant l'active d'un bouton (écran Prévisions). Le serveur :
 *   1. trouve Python 3.11 à 3.14 sur le PC ; sinon (Windows) télécharge l'installateur officiel python.org,
 *      vérifie sa signature (Python Software Foundation) et l'installe sans fenêtre dans le dossier de l'application ;
 *   2. crée un environnement isolé (venv) et y installe les modules de ml/requirements.txt
 *      (réinstallés tout seuls si la liste change avec une mise à jour) ;
 *   3. démarre le service (127.0.0.1, port libre), le surveille et le relance s'il s'arrête.
 * Une fois activé, il démarre avec le serveur. Désactivé, il s'arrête ; l'environnement reste pour une réactivation rapide.
 *
 * Variables : ML_CODE_DIR (dossier ml/), ML_RUNTIME_DIR (Python, venv, journal), ML_PYTHON (Python à utiliser).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** Python installé quand le PC n'en a pas (dernière version 3.12 publiée avec installateur Windows) */
const PYTHON_VERSION = '3.12.10';
const PYTHON_MIN = [3, 11];
const PYTHON_MAX = [3, 14];
/** Relances automatiques après un arrêt inattendu, avant d'afficher l'erreur */
const RESTART_DELAYS = [3_000, 20_000, 120_000];
/** Essais d'installation des modules quand la connexion coupe ou abîme un fichier */
const PIP_ATTEMPTS = 3;

/** Message traduit par l'application (clé française + valeurs) */
export interface MlText {
  key: string;
  vars?: (string | number)[];
}
export type MlState = 'disabled' | 'installing' | 'starting' | 'running' | 'error';
export interface MlStatus {
  managed: true;
  enabled: boolean;
  state: MlState;
  step: 'python' | 'modules' | 'start' | null;
  detail: MlText | null;
  /** Avancement global, de 0 à 1 (approximatif) */
  progress: number | null;
  error: MlText | null;
  /** Dernières lignes du journal, pour le support */
  log: string[];
  python: string | null;
  since: number | null;
  /** Python et les modules sont déjà prêts : une (ré)activation ne télécharge rien */
  installed: boolean;
}

class MlError extends Error {
  constructor(
    readonly text: MlText,
    readonly lines: string[] = [],
  ) {
    super(text.key);
  }
}

interface Options {
  dataDir: string;
  codeDir: string;
  runtimeDir: string;
  log?: (message: string) => void;
  /** Appelé quand le service devient disponible (premier démarrage, relance) */
  onReady?: (first: boolean) => void;
}

interface Installed {
  python: string;
  version: string;
  requirements: string;
  at: number;
}

const WIN = process.platform === 'win32';
const readJson = <T>(file: string): T | null => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
};
const writeJson = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(`${file}.tmp`, file);
};
const versionOk = (v: number[]) =>
  (v[0] > PYTHON_MIN[0] || (v[0] === PYTHON_MIN[0] && v[1] >= PYTHON_MIN[1])) && (v[0] < PYTHON_MAX[0] || (v[0] === PYTHON_MAX[0] && v[1] <= PYTHON_MAX[1]));

function freePort() {
  return new Promise<number>((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });
}

function health(port: number) {
  return new Promise<boolean>((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/health', timeout: 3_000 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

/** Arrête un processus et ses enfants (sous Windows, le python du venv lance l'interpréteur de base) */
function killTree(child: ChildProcess) {
  return new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) return resolve();
    const timer = setTimeout(resolve, 8_000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    if (WIN) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
    else child.kill('SIGTERM');
  });
}

export function createMlService(opts: Options) {
  const { dataDir, codeDir, runtimeDir } = opts;
  const log = opts.log ?? (() => {});
  const settingsFile = path.join(dataDir, 'ml-service.json');
  const installedFile = path.join(runtimeDir, 'install.json');
  const venvDir = path.join(runtimeDir, 'venv');
  const venvPython = WIN ? path.join(venvDir, 'Scripts', 'python.exe') : path.join(venvDir, 'bin', 'python');
  const managedPython = WIN ? path.join(runtimeDir, 'python', 'python.exe') : path.join(runtimeDir, 'python', 'bin', 'python3');
  const logFile = path.join(runtimeDir, 'service.log');

  let enabled = Boolean(readJson<{ enabled?: boolean }>(settingsFile)?.enabled);
  const requirementsHash = () => {
    try {
      return createHash('sha256').update(fs.readFileSync(path.join(codeDir, 'requirements.txt'), 'utf8')).digest('hex');
    } catch {
      return null;
    }
  };
  const isInstalled = () => fs.existsSync(venvPython) && readJson<Installed>(installedFile)?.requirements === requirementsHash();
  let status: Omit<MlStatus, 'managed' | 'enabled' | 'log' | 'installed'> = { state: 'disabled', step: null, detail: null, progress: null, error: null, python: null, since: null };
  const lines: string[] = [];
  let child: ChildProcess | null = null;
  let port: number | null = null;
  let run: Promise<void> | null = null;
  let abort: AbortController | null = null;
  let restartTimer: NodeJS.Timeout | null = null;
  let crashes = 0;
  let everReady = false;

  const remember = (text: string) => {
    for (const line of text.split(/\r?\n/)) {
      const l = line.trimEnd();
      if (!l) continue;
      lines.push(l.length > 300 ? `${l.slice(0, 300)}…` : l);
      if (lines.length > 40) lines.shift();
    }
  };
  const set = (patch: Partial<typeof status>) => {
    status = { ...status, ...patch };
  };
  const progress = (step: 'python' | 'modules' | 'start', detail: MlText, within = 0) => {
    const [from, to] = step === 'python' ? [0, 0.25] : step === 'modules' ? [0.25, 0.9] : [0.9, 1];
    set({ step, detail, progress: from + (to - from) * Math.min(1, Math.max(0, within)) });
  };

  /** Lance une commande ; rejette avec les dernières lignes si elle échoue */
  function exec(cmd: string, args: string[], o: { cwd?: string; timeout?: number; onLine?: (l: string) => void } = {}) {
    return new Promise<string>((resolve, reject) => {
      const p = spawn(cmd, args, {
        cwd: o.cwd,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1' },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        signal: abort?.signal,
        timeout: o.timeout ?? 60_000,
      });
      let out = '';
      let pending = '';
      const onData = (b: Buffer) => {
        const s = b.toString('utf8');
        out = (out + s).slice(-20_000);
        if (!o.onLine) return;
        pending += s;
        const parts = pending.split(/\r?\n/);
        pending = parts.pop() ?? '';
        for (const l of parts) if (l.trim()) o.onLine(l.trim());
      };
      p.stdout!.on('data', onData);
      p.stderr!.on('data', onData);
      p.on('error', (e) => reject(e));
      p.on('close', (code) => {
        if (code === 0) return resolve(out);
        const err = new Error(`${path.basename(cmd)} : code ${code}`) as Error & { output: string; code: number | null };
        err.output = out;
        err.code = code;
        reject(err);
      });
    });
  }

  /** Python utilisable : { exe, version } ou null */
  async function probe(cmd: string, args: string[] = []) {
    if (path.isAbsolute(cmd) && !fs.existsSync(cmd)) return null;
    try {
      const out = await exec(cmd, [...args, '-c', 'import sys, venv, ensurepip; print(sys.executable); print(sys.version_info[0], sys.version_info[1])'], { timeout: 20_000 });
      const [exe, ver] = out.trim().split(/\r?\n/).map((s) => s.trim());
      const v = ver.split(' ').map(Number);
      if (!exe || !fs.existsSync(exe) || !versionOk(v)) return null;
      return { exe, version: `${v[0]}.${v[1]}` };
    } catch {
      return null;
    }
  }

  async function findPython() {
    const candidates: [string, string[]][] = [];
    if (process.env.ML_PYTHON) candidates.push([process.env.ML_PYTHON, []]);
    candidates.push([managedPython, []]);
    if (WIN) for (const v of ['3.12', '3.13', '3.11', '3.14']) candidates.push(['py', [`-${v}`]]);
    candidates.push([WIN ? 'python' : 'python3', []]);
    for (const [cmd, args] of candidates) {
      const found = await probe(cmd, args);
      if (found) return found;
    }
    return null;
  }

  /** Windows sans Python : installateur officiel, signature vérifiée, installation sans fenêtre pour cet utilisateur */
  async function installPython() {
    if (!WIN) throw new MlError({ key: 'Python 3.11 ou plus récent est introuvable sur ce serveur. Prévenez la personne qui a installé l’application.' });
    const arch = process.arch === 'arm64' ? 'arm64' : 'amd64';
    const url = `https://www.python.org/ftp/python/${PYTHON_VERSION}/python-${PYTHON_VERSION}-${arch}.exe`;
    const installer = path.join(runtimeDir, 'telechargements', `python-${PYTHON_VERSION}-${arch}.exe`);
    fs.mkdirSync(path.dirname(installer), { recursive: true });
    log(`🧠 Prévisions : téléchargement de Python ${PYTHON_VERSION}`);
    let res: Response;
    try {
      res = await fetch(url, { signal: abort?.signal });
    } catch {
      throw new MlError({ key: 'Pas de connexion Internet : la première activation doit télécharger Python et les modules de calcul.' });
    }
    if (!res.ok || !res.body) throw new MlError({ key: 'Téléchargement de Python impossible (erreur {0}).', vars: [res.status] });
    const total = Number(res.headers.get('content-length')) || 27_000_000;
    let received = 0;
    const counter = Readable.fromWeb(res.body as never);
    counter.on('data', (b: Buffer) => {
      received += b.length;
      progress('python', { key: 'Téléchargement de Python : {0} Mo sur {1} Mo', vars: [Math.round(received / 1e6), Math.round(total / 1e6)] }, (received / total) * 0.7);
    });
    await pipeline(counter, fs.createWriteStream(installer));

    progress('python', { key: 'Vérification de la signature de Python…' }, 0.72);
    const quoted = installer.replace(/'/g, "''");
    const sig = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$s = Get-AuthenticodeSignature -LiteralPath '${quoted}'; "$($s.Status)|$($s.SignerCertificate.Subject)"`], { timeout: 60_000 }).catch(() => '');
    if (!/^Valid\|.*Python Software Foundation/m.test(sig.trim())) {
      fs.rmSync(installer, { force: true });
      throw new MlError({ key: 'Le fichier téléchargé n’est pas signé par la Python Software Foundation : installation annulée.' }, [sig.trim()]);
    }

    progress('python', { key: 'Installation de Python…' }, 0.8);
    const target = path.dirname(managedPython);
    try {
      await exec(installer, ['/quiet', 'InstallAllUsers=0', `TargetDir=${target}`, 'PrependPath=0', 'Include_launcher=0', 'InstallLauncherAllUsers=0', 'Include_test=0', 'Include_doc=0', 'Include_tcltk=0', 'Shortcuts=0', 'AssociateFiles=0', 'Include_pip=1', '/log', path.join(runtimeDir, 'installation-python.log')], { timeout: 15 * 60_000 });
    } catch (e) {
      const code = (e as { code?: number }).code;
      if (code !== 3010) throw new MlError({ key: 'L’installation de Python a échoué (code {0}).', vars: [code ?? '?'] });
    }
    fs.rmSync(installer, { force: true });
    const found = await probe(managedPython);
    if (!found) throw new MlError({ key: 'L’installation de Python a échoué (code {0}).', vars: ['?'] });
    return found;
  }

  function networkOrDisk(output: string): MlText | null {
    if (/No space left|ENOSPC|errno 28/i.test(output)) return { key: 'Espace disque insuffisant sur le PC serveur.' };
    // Fichier abîmé en route (connexion instable) : pip le refuse, un nouvel essai le retélécharge
    if (/do not match the hashes|Expected sha256|IncompleteRead|Connection broken|ProtocolError/i.test(output)) {
      return { key: 'Connexion instable : un fichier est arrivé abîmé. Réessayez ; ce qui est déjà téléchargé est gardé.' };
    }
    if (/NewConnectionError|Failed to establish|getaddrinfo|Temporary failure in name resolution|Could not fetch URL|ConnectTimeout|ReadTimeout|No matching distribution|Max retries exceeded|SSLError/i.test(output)) {
      return { key: 'Pas de connexion Internet : la première activation doit télécharger Python et les modules de calcul.' };
    }
    return null;
  }

  /** Prépare Python et les modules ; renvoie l'interpréteur du venv (rapide si tout est déjà installé) */
  async function prepare() {
    const reqFile = path.join(codeDir, 'requirements.txt');
    if (!fs.existsSync(reqFile) || !fs.existsSync(path.join(codeDir, 'loungeflow_ml'))) {
      throw new MlError({ key: 'Fichiers des prévisions introuvables ({0}) : réinstallez l’application.', vars: [codeDir] });
    }
    const requirements = fs.readFileSync(reqFile, 'utf8');
    const hash = createHash('sha256').update(requirements).digest('hex');
    const installed = readJson<Installed>(installedFile);
    const venvWorks = fs.existsSync(venvPython) && (await probe(venvPython)) !== null;
    if (installed?.requirements === hash && venvWorks) {
      set({ python: installed.version });
      return;
    }

    progress('python', { key: 'Recherche de Python sur ce PC…' });
    let base = installed && venvWorks ? { exe: installed.python, version: installed.version } : await findPython();
    if (!base) base = await installPython();
    set({ python: base.version });
    log(`🧠 Prévisions : Python ${base.version} (${base.exe})`);

    if (!venvWorks) {
      progress('python', { key: 'Préparation de l’environnement…' }, 0.9);
      fs.rmSync(venvDir, { recursive: true, force: true });
      try {
        await exec(base.exe, ['-m', 'venv', venvDir], { timeout: 5 * 60_000 });
      } catch (e) {
        const out = (e as { output?: string }).output ?? '';
        throw new MlError(networkOrDisk(out) ?? { key: 'Préparation de Python impossible.' }, out.split(/\r?\n/).slice(-12));
      }
    }

    const wanted = requirements.split(/\r?\n/).some((l) => l.trim() && !l.trim().startsWith('#'));
    if (wanted) {
      // Connexion lente ou instable : pip patiente et réessaie chaque fichier ; un fichier abîmé relance tout (le reste est en cache)
      for (let attempt = 1; ; attempt++) {
        let ready = 0;
        progress(
          'modules',
          attempt === 1 ? { key: 'Téléchargement des modules de calcul…' } : { key: 'Connexion instable : nouvel essai ({0} sur {1})…', vars: [attempt, PIP_ATTEMPTS] },
        );
        try {
          await exec(venvPython, ['-m', 'pip', 'install', '--no-input', '--progress-bar', 'off', '--prefer-binary', '--timeout', '60', '--retries', '10', '-r', reqFile], {
            cwd: codeDir,
            timeout: 60 * 60_000,
            onLine: (l) => {
              remember(l);
              const collecting = /^Collecting (\S+?)(?:[<>=!~;[ ]|$)/.exec(l);
              if (collecting) {
                // Environ 35 modules au total (avec leurs dépendances)
                progress('modules', { key: 'Modules de calcul : {0} prêt(s) · {1}', vars: [ready, collecting[1]] }, Math.min(0.85, ready / 35));
                ready++;
              } else if (/^Installing collected packages/.test(l)) {
                progress('modules', { key: 'Installation des modules de calcul…' }, 0.88);
              }
            },
          });
          break;
        } catch (e) {
          if (abort?.signal.aborted) throw e;
          const out = (e as { output?: string }).output ?? String(e);
          const problem = networkOrDisk(out);
          const lines = out.split(/\r?\n/).filter(Boolean).slice(-12);
          if (problem && problem.key !== 'Espace disque insuffisant sur le PC serveur.' && attempt < PIP_ATTEMPTS) {
            for (const l of lines) remember(l);
            log(`🧠 Prévisions : connexion instable, nouvel essai (${attempt + 1}/${PIP_ATTEMPTS})`);
            await new Promise((r) => setTimeout(r, 5_000 * attempt));
            if (abort?.signal.aborted) throw e;
            continue;
          }
          throw new MlError(problem ?? { key: 'L’installation des modules de calcul a échoué.' }, lines);
        }
      }
    }

    progress('modules', { key: 'Vérification des modules…' }, 0.95);
    try {
      await exec(venvPython, ['-c', 'import loungeflow_ml.api'], { cwd: codeDir, timeout: 5 * 60_000 });
    } catch (e) {
      const out = (e as { output?: string }).output ?? '';
      throw new MlError({ key: 'L’installation des modules de calcul a échoué.' }, out.split(/\r?\n/).filter(Boolean).slice(-12));
    }
    writeJson(installedFile, { python: base.exe, version: base.version, requirements: hash, at: Date.now() } satisfies Installed);
    log('🧠 Prévisions : modules de calcul installés');
  }

  /** Démarre le service et attend qu'il réponde */
  async function launch(signal: AbortSignal) {
    progress('start', { key: 'Démarrage du service de prévisions…' });
    const p = await freePort();
    fs.mkdirSync(runtimeDir, { recursive: true });
    const out = fs.createWriteStream(logFile, { flags: 'w' });
    const proc = spawn(venvPython, ['-m', 'uvicorn', 'loungeflow_ml.api:app', '--host', '127.0.0.1', '--port', String(p), '--log-level', 'warning'], {
      cwd: codeDir,
      env: {
        ...process.env,
        DATA_DIR: dataDir,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1',
        // Le dossier de l'application peut être en lecture seule (Program Files)
        PYTHONPYCACHEPREFIX: path.join(runtimeDir, 'pycache'),
        // Le service s'arrête quand ce tube se ferme : jamais de service orphelin, même après un arrêt brutal du serveur
        LOUNGEFLOW_WATCH_STDIN: '1',
      },
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    proc.stdin!.on('error', () => {});
    child = proc;
    const onData = (b: Buffer) => {
      out.write(b);
      remember(b.toString('utf8'));
    };
    proc.stdout!.on('data', onData);
    proc.stderr!.on('data', onData);
    proc.on('error', (e) => remember(String(e)));
    proc.on('exit', (code) => {
      out.end();
      if (child !== proc) return;
      child = null;
      port = null;
      if (enabled && status.state === 'running') crashed(code);
    });

    const deadline = Date.now() + 3 * 60_000;
    while (Date.now() < deadline) {
      if (signal.aborted) {
        await killTree(proc);
        throw new Error('annulé');
      }
      if (proc.exitCode !== null || child !== proc) throw new MlError({ key: 'Le service de prévisions ne démarre pas.' }, lines.slice(-12));
      if (await health(p)) {
        port = p;
        return;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    await killTree(proc);
    throw new MlError({ key: 'Le service de prévisions ne démarre pas.' }, lines.slice(-12));
  }

  function crashed(code: number | null) {
    remember(`Arrêt inattendu (code ${code})`);
    const delay = RESTART_DELAYS[crashes];
    crashes++;
    if (delay === undefined) {
      set({ state: 'error', step: null, detail: null, progress: null, error: { key: 'Le service de prévisions s’est arrêté plusieurs fois de suite.' } });
      log('🧠 Prévisions : arrêts répétés, service laissé arrêté');
      return;
    }
    log(`🧠 Prévisions : arrêt inattendu, relance dans ${delay / 1000} s`);
    set({ state: 'starting', step: 'start', detail: { key: 'Relance du service de prévisions…' }, progress: 0.9 });
    restartTimer = setTimeout(() => {
      restartTimer = null;
      if (enabled) start();
    }, delay);
  }

  function start() {
    if (run) return run;
    const ctl = new AbortController();
    abort = ctl;
    set({ state: 'installing', error: null, since: null });
    lines.length = 0;
    run = (async () => {
      try {
        await prepare();
        if (ctl.signal.aborted) return;
        set({ state: 'starting' });
        await launch(ctl.signal);
        const first = !everReady;
        everReady = true;
        set({ state: 'running', step: null, detail: null, progress: 1, since: Date.now() });
        log(`🧠 Prévisions : service démarré (127.0.0.1:${port})`);
        opts.onReady?.(first);
        // Une relance réussie qui tient 10 minutes remet le compteur à zéro
        setTimeout(() => {
          if (status.state === 'running') crashes = 0;
        }, 10 * 60_000).unref();
      } catch (e) {
        if (!enabled || ctl.signal.aborted) return;
        const err = e instanceof MlError ? e : new MlError({ key: 'Erreur inattendue : {0}', vars: [(e as Error).message] });
        if (err.lines.length) for (const l of err.lines) remember(l);
        set({ state: 'error', step: null, detail: null, progress: null, error: err.text });
        log(`🧠 Prévisions : ${err.text.key} ${(err.text.vars ?? []).join(' ')}`);
      } finally {
        run = null;
        abort = null;
      }
    })();
    return run;
  }

  async function stop() {
    if (restartTimer) clearTimeout(restartTimer);
    restartTimer = null;
    abort?.abort();
    await run?.catch(() => {});
    const proc = child;
    child = null;
    port = null;
    if (proc) await killTree(proc);
  }

  return {
    status(): MlStatus {
      return { managed: true, enabled, installed: isInstalled(), ...status, log: status.state === 'error' ? lines.slice(-15) : [] };
    },
    /** Adresse du service quand il tourne */
    url: () => (port && status.state === 'running' ? `http://127.0.0.1:${port}` : null),
    /** Bouton « Activer les prévisions » (et « Réessayer ») */
    enable() {
      if (!enabled) {
        enabled = true;
        writeJson(settingsFile, { enabled: true, at: Date.now() });
      }
      crashes = 0;
      if (status.state !== 'running') void start();
      return this.status();
    },
    /** Bouton « Désactiver » : arrête le service (et une installation en cours) */
    async disable() {
      enabled = false;
      writeJson(settingsFile, { enabled: false, at: Date.now() });
      await stop();
      set({ state: 'disabled', step: null, detail: null, progress: null, error: null, since: null });
      log('🧠 Prévisions : désactivées');
      return this.status();
    },
    /** Au démarrage du serveur : relance le service s'il a été activé */
    autoStart() {
      if (enabled) void start();
    },
    /** Arrêt du serveur */
    stop,
    /** Arrêt immédiat (sortie du processus) */
    killNow() {
      const proc = child;
      if (!proc?.pid) return;
      try {
        if (WIN) spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', detached: true }).unref();
        else proc.kill('SIGTERM');
      } catch {
        /* déjà arrêté */
      }
    },
  };
}

export type MlService = ReturnType<typeof createMlService>;
