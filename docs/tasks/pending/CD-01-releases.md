---
id: CD-01
title: Despliegues coordinados, tags y releases
status: pending
phase: deployment
---

# CD-01 — Despliegues coordinados, tags y releases

## Implementación

Workflows y scripts preparados en `feature/cd-releases`. Consultar [CD](../../CD.md). Esta tarea permanece pendiente hasta completar la evidencia local y remota siguiente; no se declara producción activada.

## Restante

- [ ] Verificar en Azure la instalación completa y el paquete activo con metadata OneDeploy/Kudu, incluyendo respuestas iniciales 200/201 y 202; no confundir aceptación HTTP con activación comprobada.
- [ ] Completar y verificar simulaciones de fallo de API, promoción web, smoke, publicación de release, actualización del registro y recuperación/conflictos ETag.
- [ ] Ejecutar empaquetado Linux y smoke con PostgreSQL/PostGIS y Storage descartables; verificar artefacto y checksum del run real.
- [ ] Ejecutar las pruebas Terraform con proveedores disponibles; no aplicar infraestructura desde CD.
- [ ] Registrar CI real del mismo commit en `main`, incluyendo rechazo de artefactos de PR y controles de concurrencia/cancelación.
- [ ] Configurar identidad federada Azure y permisos mínimos acotados; verificar destinos Azure/Neon y referencias Key Vault.
- [ ] Configurar environment `production` restringido a `main`, variables y secretos; token Vercel exclusivamente en ese environment.
- [ ] Habilitar releases inmutables en GitHub y verificar su configuración efectiva.
- [ ] Registrar `v0.1.0` para `8d54c77` con paquete API y despliegue Vercel efectivamente utilizados y procedencia comprobada.
- [ ] Verificar compatibilidad de esquema y datos con la versión anterior y credencial de lectura dedicada a `_prisma_migrations`.
- [ ] Mantener `CD_ENABLED=false` hasta completar la configuración y evidencia anteriores.
- [ ] Ejecutar primera publicación desde `main` mediante `workflow_dispatch`, smoke público y observación de diez minutos.
- [ ] Validar rollback coordinado y recuperación de operación interrumpida, sin restaurar datos ni revertir migraciones.
- [ ] Confirmar Render suspendido y fuera del despliegue y rollback habituales.

El ajuste de rate limiting por IP del navegador queda fuera de este alcance y requiere una tarea separada.

## Comprobaciones locales

El 30 de noviembre de 2026 pasaron `pnpm lint`, `pnpm typecheck`, `pnpm test` (91 pruebas API y 298 web) y `pnpm build`. También pasaron las 35 pruebas de scripts CI/release, el análisis sintáctico y guards PowerShell, el parseo de los cuatro workflows YAML, `terraform fmt -check -recursive` y `git diff --check`. Estas comprobaciones no sustituyen la ejecución real de los workflows ni las pruebas de recuperación indicadas arriba. No se modificó el esquema de base ni se agregaron migraciones o seeds en esta etapa.
