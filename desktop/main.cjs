/**
 * Application Windows DA Coffee (Electron).
 *
 * - Démarre le serveur de l'application dans ce processus (desktop/server.bundle.cjs, voir bundle.mjs)
 * - Ouvre la fenêtre de caisse ; les tablettes du Wi-Fi se connectent à http://<IP de ce PC>:<port>
 * - Données : %APPDATA%\DA Coffee\server-data
 * - Réglages : %APPDATA%\DA Coffee\desktop-config.json (créé au premier lancement)
 *     port        port du serveur (3000)
 *     lanAccess   true : les tablettes peuvent se connecter ; false : ce PC seulement
 *     databaseUrl PostgreSQL facultatif, ex. postgres://utilisateur:motdepasse@serveur:5432/dacoffee
 *     mlUrl       service de prévisions installé à part (facultatif ; sinon activé depuis l’écran Prévisions)
 *
 * DA_COFFEE_SMOKE=1 : démarre le serveur, vérifie qu'il répond, l'arrête proprement et quitte (tests, CI).
 *
 * Mise à jour : lancer une version plus récente alors que l'ancienne est ouverte ferme proprement
 * l'ancienne (données enregistrées) et démarre la nouvelle. Une seule DA Coffee tourne à la fois.
 */
'use strict';
const { app, BrowserWindow, Menu, dialog, shell } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const SAFE_GRAPHICS = 'da-safe-graphics';
const SMOKE = process.env.DA_COFFEE_SMOKE === '1';
const VERSION = app.getVersion();
const DEFAULT_CONFIG = { port: 3000, lanAccess: true, databaseUrl: '', mlUrl: '' };

app.setName('DA Coffee');
app.setAppUserModelId('com.dacoffee.gestion');
if (process.env.DA_COFFEE_USER_DATA) app.setPath('userData', process.env.DA_COFFEE_USER_DATA);
// L'interface n'a pas besoin de la carte graphique : on évite les pilotes défaillants des PC de caisse
app.disableHardwareAcceleration();
if (app.commandLine.hasSwitch(SAFE_GRAPHICS)) {
  // Mode de secours (après un plantage graphique) : rendu dans le processus principal, sans bac à sable graphique
  app.commandLine.appendSwitch('in-process-gpu');
  app.commandLine.appendSwitch('disable-gpu-sandbox');
}

let mainWindow = null;
let backendStarted = false;
let quitting = false;

// ---------------------------------------------------------------------------- Réglages
function readConfig() {
  const file = path.join(app.getPath('userData'), 'desktop-config.json');
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(DEFAULT_CONFIG, null, 2)}\n`);
    return { ...DEFAULT_CONFIG };
  }
  try {
    return { ...DEFAULT_CONFIG, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (e) {
    throw new Error(`Le fichier de réglages est illisible (${file}) : ${e.message}`);
  }
}

const VIRTUAL = /virtual|vmware|vmnet|vbox|hyper-v|vethernet|wsl|docker|loopback|bluetooth|tailscale|zerotier|vpn|tap/i;

/** Adresses du PC sur le réseau local (pour les tablettes) : Wi-Fi d'abord, cartes virtuelles en dernier */
function lanAddresses() {
  const score = (name, address) =>
    (/wi-?fi|wlan|wireless|sans fil/i.test(name) ? 0 : /ethernet|^eth|^en/i.test(name) ? 1 : 2) +
    (VIRTUAL.test(name) ? 10 : 0) +
    // Les cartes hôtes des machines virtuelles prennent souvent l'adresse en .1
    (/\.1$/.test(address) ? 5 : 0) +
    (/^(192\.168|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address) ? 0 : 3);
  return Object.entries(os.networkInterfaces())
    .flatMap(([name, list]) => (list || []).filter((i) => i.family === 'IPv4' && !i.internal).map((i) => ({ name, address: i.address })))
    .sort((a, b) => score(a.name, a.address) - score(b.name, b.address))
    .map((i) => i.address);
}

// ---------------------------------------------------------------------------- Serveur
function portIsFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, '0.0.0.0');
  });
}

/** Un serveur DA Coffee répond déjà sur ce port (npm start, autre fenêtre…) ? */
async function existingServer(base) {
  try {
    const info = await (await fetch(`${base}/api/info`, { signal: AbortSignal.timeout(2000) })).json();
    return info && info.app === 'da-coffee-server';
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------- Impression silencieuse
/**
 * Pont utilisé par le serveur (server/printing.ts) pour imprimer les bons de préparation sur une
 * imprimante installée sur ce PC, sans aucune fenêtre ni confirmation.
 */
function hiddenWindow(widthPx) {
  return new BrowserWindow({ show: false, width: widthPx, height: 900, webPreferences: { contextIsolation: true, sandbox: true, spellcheck: false } });
}

globalThis.daCoffeeDesktop = {
  async listPrinters() {
    await app.whenReady();
    const win = hiddenWindow(400);
    try {
      const list = await win.webContents.getPrintersAsync();
      return list.map((p) => ({ name: p.name, label: p.displayName || p.name, isDefault: !!p.isDefault }));
    } finally {
      win.destroy();
    }
  },
  async printHtml(html, deviceName, widthMm) {
    await app.whenReady();
    const win = hiddenWindow(Math.round((widthMm * 96) / 25.4) + 40);
    try {
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      // Hauteur réelle du bon : le papier en rouleau est coupé juste après
      const heightPx = await win.webContents.executeJavaScript('document.documentElement.scrollHeight');
      const height = Math.max(60000, Math.ceil((heightPx * 25400) / 96) + 8000);
      await new Promise((resolve, reject) =>
        win.webContents.print(
          { silent: true, deviceName, printBackground: true, margins: { marginType: 'none' }, pageSize: { width: widthMm * 1000, height } },
          (ok, reason) => (ok ? resolve() : reject(new Error(reason || 'impression refusée par Windows'))),
        ),
      );
    } finally {
      win.destroy();
    }
  },
};

function startBackend(config) {
  process.env.APP_ROOT = app.getAppPath();
  process.env.APP_VERSION = VERSION;
  process.env.HOST = config.lanAccess === false ? '127.0.0.1' : '0.0.0.0';
  process.env.PORT = String(config.port);
  process.env.DATA_DIR = path.join(app.getPath('userData'), 'server-data');
  if (config.databaseUrl) process.env.DATABASE_URL = config.databaseUrl;
  if (config.mlUrl) process.env.ML_URL = config.mlUrl;
  // Prévisions : activées depuis l'écran Prévisions ; Python et ses modules vont dans le dossier de l'application
  process.env.ML_CODE_DIR = app.isPackaged ? path.join(process.resourcesPath, 'ml') : path.join(app.getAppPath(), 'ml');
  process.env.ML_RUNTIME_DIR = path.join(app.getPath('userData'), 'ml-runtime');
  require(path.join(app.getAppPath(), 'desktop', 'server.bundle.cjs'));
  backendStarted = true;
}

async function waitForBackend(base) {
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      if ((await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(2000) })).ok) return;
    } catch {
      /* démarrage en cours */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Le serveur local ne démarre pas. Consultez les réglages (menu Aide › Dossier des données).');
}

/** Démarre le serveur (ou réutilise celui qui tourne déjà) et renvoie son adresse locale */
async function prepareBackend(config) {
  const base = `http://127.0.0.1:${config.port}`;
  if (await portIsFree(config.port)) {
    startBackend(config);
  } else if (!(await existingServer(base))) {
    throw new Error(`Le port ${config.port} est déjà utilisé par un autre programme.\nIndiquez un autre port dans desktop-config.json (menu Aide › Dossier des données).`);
  }
  await waitForBackend(base);
  return base;
}

// ---------------------------------------------------------------------------- Fenêtre
function buildMenu(config) {
  const addresses = lanAddresses();
  const template = [
    {
      label: 'Affichage',
      submenu: [
        { role: 'reload', label: 'Recharger' },
        { role: 'togglefullscreen', label: 'Plein écran' },
        { type: 'separator' },
        { role: 'zoomIn', label: 'Agrandir' },
        { role: 'zoomOut', label: 'Réduire' },
        { role: 'resetZoom', label: 'Taille normale' },
      ],
    },
    {
      label: 'Aide',
      submenu: [
        {
          label: 'Adresse pour les tablettes',
          click: () =>
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'DA Coffee',
              message: config.lanAccess === false ? 'Accès réseau désactivé' : 'Sur chaque tablette, ouvrez :',
              detail:
                config.lanAccess === false
                  ? 'Les tablettes ne peuvent pas se connecter (lanAccess: false dans desktop-config.json).'
                  : `${addresses.map((a) => `http://${a}:${config.port}`).join('\n') || 'Aucun réseau détecté'}\n\nLa tablette et ce PC doivent être sur le même Wi-Fi. Au premier lancement, autorisez « DA Coffee » dans le pare-feu Windows (réseau privé).`,
            }),
        },
        { label: 'Dossier des données et réglages', click: () => shell.openPath(app.getPath('userData')) },
        { type: 'separator' },
        { label: `DA Coffee ${app.getVersion()}`, enabled: false },
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}

async function createWindow(config) {
  const base = await prepareBackend(config);
  const address = config.lanAccess === false ? '' : lanAddresses()[0];
  const title = address ? `DA Coffee ${VERSION} — tablettes : http://${address}:${config.port}` : `DA Coffee ${VERSION}`;
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1000,
    minHeight: 680,
    show: false,
    title,
    icon: path.join(__dirname, 'resources', 'icon.png'),
    backgroundColor: '#fbf4ec',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, spellcheck: false },
  });
  Menu.setApplicationMenu(buildMenu(config));
  // Le titre reste celui de l'application (avec l'adresse pour les tablettes)
  mainWindow.on('page-title-updated', (e) => e.preventDefault());
  // Liens externes dans le navigateur ; la fenêtre ne quitte jamais l'application
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url) && !url.startsWith(base)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(base)) {
      e.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });
  mainWindow.once('ready-to-show', () => {
    mainWindow.maximize();
    mainWindow.show();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    // Une impression en cours (fenêtre cachée) ne doit pas garder l'application ouverte
    app.quit();
  });
  // Quelques essais : juste après la fermeture d'une ancienne version, le premier chargement peut échouer
  for (let attempt = 1; ; attempt++) {
    try {
      await mainWindow.loadURL(base);
      return;
    } catch (e) {
      if (attempt >= 4 || !mainWindow || mainWindow.isDestroyed()) throw e;
      await sleep(1000 * attempt);
    }
  }
}

// ---------------------------------------------------------------------------- Cycle de vie
/** Arrêt propre : le serveur enregistre les données (fichier + PostgreSQL) avant de quitter */
app.on('before-quit', (e) => {
  if (!backendStarted || quitting) return;
  e.preventDefault();
  quitting = true;
  process.emit('SIGTERM');
});

// Plantage du rendu graphique (pilote, machine virtuelle, bureau à distance) : relance en mode de secours
app.on('child-process-gone', (_e, details) => {
  if (details.type !== 'GPU' || details.reason === 'clean-exit' || app.commandLine.hasSwitch(SAFE_GRAPHICS)) return;
  app.relaunch({ args: [...process.argv.slice(1), `--${SAFE_GRAPHICS}`] });
  app.exit(0);
});

async function smokeTest() {
  try {
    const config = { ...readConfig(), port: Number(process.env.PORT || readConfig().port) };
    const base = await prepareBackend(config);
    const info = await (await fetch(`${base}/api/info`)).json();
    const page = await (await fetch(base)).text();
    if (info.app !== 'da-coffee-server' || !page.includes('<div id="root">')) throw new Error('réponse inattendue');
    console.log(`SMOKE OK ${base} (données : ${process.env.DATA_DIR})`);
    process.emit('SIGTERM'); // arrêt propre → code 0
  } catch (e) {
    console.error(`SMOKE ÉCHEC : ${e.message}`);
    app.exit(1);
  }
}

// ---------------------------------------------------------------------------- Une seule DA Coffee, la plus récente
/** a est-elle plus récente que b ? (versions « 0.1.4 ») */
function isNewer(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}

const run = (file, args) => new Promise((resolve) => execFile(file, args, { windowsHide: true }, (err, stdout) => resolve(err ? '' : String(stdout))));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Le processus existe-t-il encore ? */
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

/** Processus qui écoute sur le port du serveur (l'ancienne DA Coffee) */
async function portOwner(port) {
  const out = await run('netstat', ['-ano', '-p', 'TCP']);
  const line = out.split(/\r?\n/).find((l) => new RegExp(`:${port}\\s+\\S+\\s+LISTENING`, 'i').test(l));
  return line ? Number(line.trim().split(/\s+/).pop()) : 0;
}

/**
 * Cette instance n'a pas obtenu la main : une DA Coffee est déjà ouverte.
 * - même version ou plus récente : elle revient au premier plan, on s'arrête ;
 * - plus ancienne : on la ferme proprement (elle enregistre ses données), puis on prend sa place
 *   dans ce même processus. Jamais de relance : avec l'exe portable, la relance se décompresse dans
 *   le même dossier temporaire que le lanceur précédent est en train d'effacer (fenêtre « ERR_FAILED »).
 */
async function replaceOlderInstance() {
  const config = readConfig();
  let info = null;
  try {
    info = await (await fetch(`http://127.0.0.1:${config.port}/api/info`, { signal: AbortSignal.timeout(2500) })).json();
  } catch {
    /* pas de serveur joignable */
  }
  // 0.1.3 et avant ne donnent pas leur version : elles sont forcément plus anciennes
  if (!info || info.app !== 'da-coffee-server' || !isNewer(VERSION, info.appVersion || '0')) return app.quit();
  // Lancer la nouvelle version, c'est vouloir l'utiliser : l'ancienne est fermée proprement, sans question
  const pid = await portOwner(config.port);
  if (!pid) {
    await dialog.showMessageBox({ type: 'warning', title: 'DA Coffee', message: 'Fermez l’ancienne fenêtre DA Coffee, puis relancez cette version.' });
    return app.quit();
  }
  // Fermeture normale d'abord (sa fenêtre reçoit « fermer » : l'ancienne version enregistre ses données),
  // forcée en dernier recours. Sans /T : avec /T, Windows refuse la fermeture normale d'Electron (processus enfants).
  await run('taskkill', ['/PID', String(pid)]);
  for (let i = 0; i < 60 && alive(pid); i++) await sleep(250);
  if (alive(pid)) await run('taskkill', ['/PID', String(pid), '/T', '/F']);
  for (let i = 0; i < 20 && (await portOwner(config.port)); i++) await sleep(250);
  await sleep(800); // ses processus de rendu et de réseau se terminent juste après elle
  for (let i = 0; i < 20 && !app.requestSingleInstanceLock({ version: VERSION }); i++) await sleep(250);
  if (!app.hasSingleInstanceLock()) return app.quit();
  startPrimary();
}

/** Cette instance est la DA Coffee du PC : serveur, fenêtre, et les lancements suivants la ramènent au premier plan */
function startPrimary() {
  app.on('second-instance', (_e, _argv, _cwd, data) => {
    // Une version plus récente qui démarre nous ferme elle-même (replaceOlderInstance) : ne rien faire
    if (data && isNewer(data.version, VERSION)) return;
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(async () => {
    try {
      await createWindow(readConfig());
    } catch (e) {
      await dialog.showMessageBox({ type: 'error', title: 'DA Coffee', message: 'DA Coffee ne peut pas démarrer', detail: e.message });
      // Serveur démarré : arrêt normal (données enregistrées)
      if (backendStarted) app.quit();
      else app.exit(1);
    }
  });
}

if (SMOKE) {
  app.whenReady().then(smokeTest);
} else if (!app.requestSingleInstanceLock({ version: VERSION })) {
  // Sans chemin d'exe dans le message : les 0.1.4 et 0.1.5 ouvertes ne tentent pas de se relancer vers nous
  app.whenReady().then(replaceOlderInstance).catch(() => app.quit());
} else {
  startPrimary();
}
