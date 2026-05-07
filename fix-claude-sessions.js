/**
 * Fix Claude Desktop sessions not appearing in sidebar.
 * v4 — 2026-04-11
 *
 * Root cause: MSIX VFS reparse point causes EXDEV error when Desktop
 * tries to rename .json.tmp → .json (cross-device link C: → D:).
 * Sessions stay as .json.tmp and are lost on restart.
 *
 * Fix: copy .json.tmp → .json for all sessions.
 *
 * Usage:
 *   node fix-claude-sessions.js          Interactive — kills Desktop, copies, you reopen
 *   node fix-claude-sessions.js --auto   Silent — copies without killing Desktop (for scheduled tasks)
 *
 * Tracking: https://github.com/anthropics/claude-code/issues/46881
 */

const { readdir, readFile, copyFile, access, stat, unlink } = require('fs/promises');
const { join } = require('path');
const { execSync } = require('child_process');
const { existsSync, realpathSync } = require('fs');

const APPDATA = process.env.APPDATA;
const LOCALAPPDATA = process.env.LOCALAPPDATA;

function resolveClaudeDir() {
  const candidates = [
    join(APPDATA, 'Claude'),
    ...findMsixPaths(),
  ];

  for (const candidate of candidates) {
    try {
      if (!existsSync(candidate)) continue;
      const real = realpathSync(candidate);
      const sessionsDir = join(real, 'claude-code-sessions');
      if (existsSync(sessionsDir)) {
        return { claudeDir: real, sessionsDir, source: candidate };
      }
    } catch {}
  }
  return null;
}

function findMsixPaths() {
  const paths = [];
  try {
    const packagesDir = join(LOCALAPPDATA, 'Packages');
    if (existsSync(packagesDir)) {
      const entries = require('fs').readdirSync(packagesDir);
      for (const entry of entries) {
        if (entry.startsWith('Claude_')) {
          paths.push(join(packagesDir, entry, 'LocalCache', 'Roaming', 'Claude'));
        }
      }
    }
  } catch {}
  return paths;
}

function getClaudeProcesses() {
  try {
    const out = execSync(
      'powershell -Command "Get-Process -Name claude -ErrorAction SilentlyContinue | Select-Object Id,Path | ConvertTo-Csv -NoTypeInformation"',
      { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
    );
    const desktop = [];
    const cli = [];
    for (const line of out.split(/\r?\n/).slice(1)) {
      const match = line.match(/"(\d+)","(.+)"/);
      if (!match) continue;
      const pid = parseInt(match[1]);
      const path = match[2];
      if (path.includes('WindowsApps')) desktop.push(pid);
      else if (path.includes('claude-code')) cli.push(pid);
    }
    return { desktop, cli };
  } catch {
    return { desktop: [], cli: [] };
  }
}

function killDesktopProcesses() {
  const procs = getClaudeProcesses();
  console.log(`  Desktop: ${procs.desktop.length} proceso(s) — se cerraran`);
  console.log(`  CLI: ${procs.cli.length} proceso(s) — se mantienen`);

  if (procs.desktop.length === 0) {
    console.log('  Desktop no esta corriendo.');
    return true;
  }

  for (const pid of procs.desktop) {
    try { execSync(`taskkill /F /PID ${pid} /T`, { stdio: 'pipe' }); } catch {}
  }

  const after = getClaudeProcesses();
  if (after.desktop.length > 0) {
    for (const pid of after.desktop) {
      try { execSync(`taskkill /F /PID ${pid}`, { stdio: 'pipe' }); } catch {}
    }
  }

  console.log('  Desktop cerrado.');
  return true;
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function findSessionFiles(sessionsDir) {
  const entries = [];

  async function walk(dir) {
    let items;
    try { items = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const item of items) {
      const fullPath = join(dir, item.name);
      if (item.isDirectory()) {
        await walk(fullPath);
      } else if (item.name.startsWith('local_') && item.name.endsWith('.json.tmp')) {
        const baseName = item.name.replace('.json.tmp', '');
        const jsonPath = join(dir, baseName + '.json');
        const jsonExists = existsSync(jsonPath);

        let title = '(untitled)';
        let createdAt = null;
        try {
          const raw = await readFile(fullPath, 'utf-8');
          const content = JSON.parse(raw);
          title = content.title || '(untitled)';
          createdAt = content.createdAt;
        } catch {}

        entries.push({
          tmpPath: fullPath,
          jsonPath,
          jsonExists,
          baseName,
          title,
          createdAt,
        });
      }
    }
  }

  await walk(sessionsDir);
  return entries;
}

async function main() {
  const autoMode = process.argv.includes('--auto');

  if (!autoMode) {
    console.log('=== Fix Claude Desktop Sessions (v4) ===');
    console.log('=== Causa: EXDEV cross-device rename en MSIX VFS ===\n');
  }

  const resolved = resolveClaudeDir();
  if (!resolved) {
    if (!autoMode) console.error('  ERROR: No se encontro directorio de Claude con sesiones.');
    process.exit(1);
  }

  if (!autoMode) {
    console.log(`[1/4] Rutas resueltas: ${resolved.sessionsDir}\n`);
    console.log('[2/4] Cerrando Claude Desktop...');
    killDesktopProcesses();
    await sleep(2000);
    console.log();
    console.log('[3/4] Escaneando sesiones...');
  }

  const sessions = await findSessionFiles(resolved.sessionsDir);
  const needsFix = sessions.filter(s => !s.jsonExists);

  if (!autoMode) {
    console.log(`  Encontradas: ${sessions.length}, atascadas: ${needsFix.length}\n`);
  }

  if (needsFix.length === 0) {
    if (!autoMode) console.log('  Todas las sesiones ya tienen su .json. Nada que arreglar.');
    if (autoMode) console.log(JSON.stringify({ fixed: 0, total: sessions.length }));
    return;
  }

  if (!autoMode) console.log(`[4/4] Copiando ${needsFix.length} archivo(s) .json.tmp → .json...`);

  let fixed = 0;
  let failed = 0;

  for (const session of needsFix) {
    try {
      await copyFile(session.tmpPath, session.jsonPath);
      fixed++;
      if (!autoMode) {
        const date = session.createdAt
          ? new Date(session.createdAt).toLocaleDateString('es-MX')
          : '?';
        console.log(`  [OK] ${session.title} (${date})`);
      }
    } catch (e) {
      failed++;
      if (!autoMode) console.log(`  [FAIL] ${session.baseName}: ${e.message}`);
    }
  }

  if (autoMode) {
    console.log(JSON.stringify({ fixed, failed, total: sessions.length }));
  } else {
    console.log(`\n=== Listo! Copiadas: ${fixed}, fallidas: ${failed}, total: ${sessions.length} ===`);
    if (fixed > 0) {
      console.log('\nAbre Claude Desktop y revisa el sidebar.');
    }
  }
}

main().catch(e => {
  console.error('\nError fatal:', e);
  process.exit(1);
});
