# Bug: Sesiones de Claude Code no aparecen en sidebar de Claude Desktop (Windows)

## Resumen
**Causa raiz**: EXDEV (cross-device link not permitted). El MSIX VFS crea un reparse point de `%APPDATA%\Claude` (drive C:) hacia `D:\WpSystem\...\Claude` (drive D:). Cuando Desktop hace `fs.rename('.json.tmp', '.json')` para guardar sesiones, falla con EXDEV porque el OS interpreta el rename como cross-device.

**Resultado**: Las sesiones quedan como `.json.tmp` y nunca se finalizan como `.json`. Al reiniciar Desktop, no las carga.

**Fix**: Copiar `.json.tmp` → `.json` con `fs.copyFile()` (que si funciona cross-device). Script v4 hace esto automaticamente.

**Nota**: El modulo `marketplaceFileOps` de Desktop SI tiene fallback para EXDEV ("falling back to direct write"). El modulo de sesiones NO lo tiene — es un bug pendiente de Anthropic.

---

## Arquitectura de storage

| Componente | Ubicacion | Formato |
|---|---|---|
| Datos de sesion (conversacion) | `~/.claude/projects/<project>/<sessionId>.jsonl` | JSONL append-only |
| Indice CLI | `~/.claude/projects/<project>/sessions-index.json` | JSON |
| Metadata Desktop | `%APPDATA%\Claude\claude-code-sessions\<accountId>\<orgId>\local_*.json.tmp` | JSON |
| Metadata finalizada | Misma ruta pero `local_*.json` (sin .tmp) | JSON |
| Indice sidebar (LevelDB) | `%APPDATA%\Claude\Local Storage\leveldb\` claves `LSS-cc-local_<uuid>` | LevelDB |

Desktop guarda metadata de sesion en `.json.tmp` (atomic write pattern). Luego hace `rename(.tmp, .json)` para finalizar. Si el rename falla (EXDEV en MSIX), la sesion se pierde al reiniciar.

El sidebar lee de LevelDB claves `LSS-cc-*`. Desktop las crea automaticamente cuando tiene archivos `.json` validos. **No es necesario inyectar en LevelDB** — eso no funciona porque Desktop limpia claves que no reconoce al reiniciar.

---

## MSIX: Claude Desktop es un paquete AppX

### Datos clave
- Package: `Claude_pzs8sxrjxfjjc`
- Instalado en: `C:\Program Files\WindowsApps\Claude_<version>_x64__pzs8sxrjxfjjc\app\Claude.exe`
- **VFS reparse point**: `%APPDATA%\Claude` apunta a:
  `C:\WpSystem\<SID>\AppData\Local\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Roaming\Claude`
- El reparse point cruza drives (C: → D:) lo que causa EXDEV en `fs.rename()`
- `fs.copyFile()` SI funciona cross-device — es el workaround correcto

### Diagnostico EXDEV
En `%APPDATA%\Claude\logs\main.log` buscar:
```
EXDEV: cross-device link not permitted, rename
```
Si hay miles de estas lineas, el bug esta activo. Verificado: 3,790 errores desde la primera sesion.

---

## Procesos y locks

### Dos tipos de claude.exe
| Proceso | Path contiene | Bloquea LevelDB? |
|---|---|---|
| Claude Desktop (Electron) | `WindowsApps` | **SI** |
| Claude Code CLI | `claude-code` | **NO** |

### Regla critica
**NUNCA usar `taskkill /IM claude.exe`** — mata ambos. Filtrar por path:
```powershell
Get-Process -Name claude | Where-Object { $_.Path -like '*WindowsApps*' }
```

---

## Fix script

### Archivos
- Script: `C:\Users\luis\fix-claude-sessions.js` (CommonJS, sin dependencias externas)
- Wrapper: `C:\Users\luis\fix-claude-sessions.bat`
- **Ya no requiere `classic-level`** — v4 no toca LevelDB

### Version actual: v4 (2026-04-11)
Flujo:
1. Resuelve ruta real de Claude (realpathSync + fallback MSIX packages)
2. Mata solo Desktop (filtra por `WindowsApps` en path)
3. Escanea `claude-code-sessions` recursivamente por `local_*.json.tmp`
4. Para cada `.json.tmp` sin `.json` correspondiente: `fs.copyFile(tmp, json)`
5. Usuario reabre Desktop — sesiones aparecen

### Como ejecutar
1. `node fix-claude-sessions.js` o doble click en `fix-claude-sessions.bat`
2. Desktop se cierra automaticamente, CLI sigue vivo
3. Reabrir Desktop despues

### Limitacion
El bug de EXDEV sigue activo en Desktop. Cada nueva sesion de Code creara `.json.tmp` pero fallara el rename a `.json`. Re-ejecutar el script periodicamente hasta que Anthropic arregle el bug.

---

## Historial de versiones

### v4 (2026-04-11) — FIX CORRECTO
- Descubrimiento: el problema NO es LevelDB, es EXDEV en `fs.rename()`
- Solucion: `fs.copyFile(.json.tmp, .json)` — simple, sin dependencias
- Eliminada dependencia de `classic-level`
- Desktop crea las claves LevelDB automaticamente al encontrar archivos `.json`

### v3 (2026-04-11) — NO FUNCIONABA
- Enfoque: inyectar claves `LSS-cc-*` en LevelDB
- Problema: Desktop limpia claves desconocidas al reiniciar (compaction)
- Las entradas inyectadas se perdian al abrir Desktop

---

## GitHub Issues relacionados
- [#22723](https://github.com/anthropics/claude-code/issues/22723) — Desktop "Local" filter no muestra sesiones CLI
- [#25579](https://github.com/anthropics/claude-code/issues/25579) — MSIX usa wrong userData path
- [#26758](https://github.com/anthropics/claude-code/issues/26758) — MSIX VFS rompe streaming de Cowork
- [#29172](https://github.com/anthropics/claude-code/issues/29172) — Sessions desaparecen despues de restart
- [#29373](https://github.com/anthropics/claude-code/issues/29373) — Update pierde historial en migracion de directorios
- [#31787](https://github.com/anthropics/claude-code/issues/31787) — Sessions desaparecen, posible conflicto VS Code + Desktop

---

## Troubleshooting

### Sesiones no aparecen despues de ejecutar el script
1. Verificar que se crearon archivos `.json` (sin .tmp) en `claude-code-sessions`
2. Verificar logs: `%APPDATA%\Claude\logs\main.log`
3. Verificar que Desktop se cerro completamente antes del fix

### El script no encuentra sesiones
- Verificar que `%APPDATA%\Claude\claude-code-sessions\` existe y tiene subdirectorios con `.json.tmp`
