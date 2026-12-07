# Despliegues y releases coordinados

Implementación en `feature/cd-releases`. La activación productiva permanece pendiente; estos archivos no acreditan un despliegue real ni la publicación de la referencia inicial.

## Flujo implementado

- CI conserva sus verificaciones y agrega empaquetado Linux de Functions, revisión del ZIP, smoke descartable y manifiesto con SHA, ejecución CI y checksum.
- `production-release.yml` obtiene primero `main` mediante checkout sin persistir credenciales, para disponer de la política local que valida el candidato. Después de comprobar el CI exitoso de ese commit exacto, conserva un segundo checkout del SHA validado. Esto evita importar scripts ausentes en un runner limpio sin ejecutar código del candidato antes de validarlo. `scripts/ci/release-checkout.test.mjs` cubre ese orden y el rechazo de ejecuciones de PR, commits distintos, otras ramas y CI fallidos. La versión se calcula a partir de commits no merge: `feat` y cambios incompatibles en `0.x` incrementan minor; los restantes incrementan patch.
- `deploy-production.yml` serializa las operaciones con `falta-gente-production`, prepara Vercel sin dominio, verifica Azure/Neon/Key Vault y migraciones, publica la API, promueve web y observa diez minutos antes de publicar la release.
- `production-rollback.yml` permite seleccionar una release publicada o recuperar una operación interrumpida. No restaura datos ni revierte migraciones.
- El registro privado usa escrituras condicionales por ETag. Una aplicación saludable cuya release no pudo publicarse conserva un estado pendiente para reintentar esa publicación sin volver a desplegar.
- `apps/web/vercel.json` desactiva el despliegue Git nativo. Los workflows permanecen inactivos salvo `CD_ENABLED=true`.

## Contratos y seguridad

El ZIP y `manifest.json` identifican el artefacto CI por commit, run y digest. La release adjunta `azure-functions.zip`, `azure-functions.zip.sha256` y `release-manifest.json`, con versión y despliegues Azure/Vercel. No se actualiza `package.json` automáticamente ni se reemplazan artefactos publicados.

El environment `production` debe permitir sólo `main`. La identidad Azure usa OIDC; el token Vercel se guarda como secreto de ese environment. La consulta de `_prisma_migrations` usa una credencial dedicada de lectura en Key Vault. CD no ejecuta DDL, seeds, Terraform ni rotaciones, ni utiliza credenciales locales de `.runtime`.

Baseline, publicación y rollback fijan `azure/login` al commit `a65d910e8af852a8061c627c456678983e180302`, verificado contra el tag oficial `v2.2.0` y su `action.yml`. La referencia anterior no existía en el repositorio oficial e impedía resolver la acción. `scripts/ci/azure-login-pin.test.mjs` comprueba todas las invocaciones para evitar referencias divergentes; no se cambian la versión prevista, los inputs ni los permisos OIDC.

El baseline consulta la Function App mediante `Invoke-AzureJson`, que distingue fallos de Azure CLI sin mostrar su respuesta completa. Reutiliza `ConvertTo-FunctionAppState` para admitir `defaultHostName` en la raíz o dentro de `properties`, manteniendo la comparación exacta del nombre y dominio aprobados. `deployment.test.ps1` ejecuta el bloque real del workflow con respuestas ficticias planas, anidadas, contradictorias y errores del CLI. La incompatibilidad del formato anidado se reproduce offline; no se afirma que ese fuera el formato de la ejecución remota fallida ni que el baseline productivo ya esté registrado.

La identidad del despliegue Vercel se valida contra su URL canónica exacta, ID, proyecto, commit, estado `READY` y target `production`. `meta.urlHostname` es un metadato opcional: su ausencia no bloquea el baseline; si está presente debe coincidir con el hostname aprobado. `release-baseline.test.mjs` cubre ausencia, coincidencia y contradicción del metadato, así como el rechazo de otro despliegue, otra URL o una URL con parámetros.

El registro privado normaliza el encabezado ETag de lectura a una única cadena entre comillas antes de enviarlo en `If-Match`; rechaza valores ausentes, múltiples o malformados sin escribir. Conserva `If-None-Match: *` exclusivamente para crear un registro inexistente y no reintenta ni fuerza sobrescrituras. Un PUT fallido distingue HTTP 412 de otros errores HTTP y fallos de transporte; los diagnósticos sólo incluyen estado HTTP y códigos de Storage de una lista permitida, sin cuerpos, tokens ni URLs. Las pruebas offline de `production-state.test.ps1` cubren encabezados de tipo `String[]`, `ready`, `abort`, conflictos sin sobrescritura y errores de autorización, servidor y red, también bajo modo estricto. Estas pruebas no acreditan la causa HTTP de una ejecución remota anterior ni recuperan operaciones productivas interrumpidas.

Los smokes productivos no crean usuarios ni fixtures. Verifican salud, catálogo, sesión anónima y protecciones de cookies, Origin y CSRF. No hay nuevos endpoints públicos.

## Activación y evidencia pendientes

La lista de trabajo restante y las comprobaciones aún necesarias se mantienen en [CD-01](tasks/pending/CD-01-releases.md). No habilitar CD sólo por haber incorporado los workflows.

La referencia `v0.1.0` debe corresponder al commit `8d54c77` y conservar el paquete API y despliegue Vercel efectivamente validados. Todavía no se creó ese tag ni su release. Debe verificarse esa procedencia antes de usarla como origen de rollback.

Render permanece fuera de las rutas de despliegue y recuperación habituales. Las migraciones productivas y su compatibilidad con esquema y datos anteriores requieren un proceso controlado independiente.
