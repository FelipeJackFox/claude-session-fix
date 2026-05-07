# claude-session-fix

Workaround para el bug EXDEV de Claude Code Desktop (MSIX/Windows) donde las sesiones desaparecen del sidebar.

## Causa raiz

 falla por cruce de drives en VFS reparse point del MSIX.

GitHub Issue: https://github.com/anthropics/claude-code/issues/46881

## Uso

`powershell
# Modo manual (mata Desktop, copia, reabre)
node fix-claude-sessions.js

# Modo auto (sin matar Desktop, para scheduled tasks cada N horas)
node fix-claude-sessions.js --auto
`

## Documentacion completa

Ver .
