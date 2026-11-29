# Adaptación del backend a Azure Functions

## Alcance

El backend conserva NestJS, Express, Prisma y sus contratos HTTP. El servidor tradicional continúa disponible para Docker y Render. Esta etapa prepara y verifica el código; no crea recursos de Azure ni cambia el destino productivo de Vercel.

## Runtime y contratos

- `src/application.ts` reutiliza una promesa de inicialización de Nest por worker y permite reintentar si falla.
- `src/main.ts` mantiene el servidor tradicional y requiere `PORT`.
- `src/functions/index.ts` selecciona `FALTA_GENTE_RUNTIME=azure-functions` antes de importar los módulos del runtime Node.js v4.
- El trigger HTTP conserva `/health`, `/api/v1` y OpenAPI, métodos, query, respuestas y múltiples cookies. El body tiene un límite de 100 KiB.
- Cookies, CORS, Origin, CSRF, permisos y límites por endpoint conservan sus controles.
- En producción el adaptador exige una IP válida en `client-ip` y descarta `x-forwarded-for` del cliente. Sin ella devuelve `503 TRUSTED_CLIENT_IP_UNAVAILABLE`. La sustitución efectiva de ese encabezado por Azure y su comportamiento detrás de Vercel deben comprobarse antes del traslado productivo.
- El Timer Trigger ejecuta `WaitlistService.expireDue()` cada 30 segundos con monitor de ejecuciones. En Functions se desactivan el intervalo y la pasada inicial del servidor tradicional; las transacciones del dominio siguen protegiendo las reservas.
- Recuperación de contraseña espera el correo y mantiene una respuesta genérica con un piso de 11 segundos, también para cuentas desconocidas o fallos de envío.
- La integración con `dev` conserva el centro de notificaciones y los avisos push. Su procesamiento sigue disponible en `POST /api/v1/internal/notifications/process`, protegido por `NOTIFICATION_PROCESS_TOKEN`; no se agrega un scheduler push en esta adaptación. Para habilitar los envíos se conserva la configuración `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` y `VAPID_SUBJECT`. El timer de esta etapa procesa únicamente vencimientos de lista de espera.

## Persistencia y configuración

El throttler utiliza PostgreSQL en ambos runtimes: las migraciones `202611270001_shared_throttling` y `202611270002_atomic_throttling` agregan tablas y una función atómica con bloqueo por bucket. Deben aplicarse antes de desplegar este código, incluso si se conserva Render. Las migraciones y los seeds nunca se ejecutan al arrancar la aplicación.

Prisma se reutiliza por worker. En Functions, `DATABASE_CONNECTION_LIMIT` permite entre 1 y 20 conexiones, con valor predeterminado 3; `pool_timeout` toma 10 segundos si la URL no lo especifica. La concurrencia y el máximo de instancias deben ajustarse junto con el pool. Neon utiliza conexión pooled para runtime y directa para administración.

`local.settings.example.json` contiene únicamente valores locales de ejemplo. No versionar `local.settings.json`, URLs reales, claves de correo ni secretos JWT o CSRF. Producción requiere la configuración de email existente; no debe utilizar los valores del smoke test.

## Empaquetado y comprobaciones

Desde la raíz del repositorio, con Docker disponible:

```powershell
powershell -NoProfile -File scripts/azure-functions/package-path.test.ps1
powershell -NoProfile -File scripts/azure-functions/package.ps1
powershell -NoProfile -File scripts/azure-functions/smoke.ps1
```

El paquete Linux Node 22 se genera en `artifacts/azure-functions/azure-functions.zip`, preservando los enlaces relativos de pnpm. Incluye Prisma, Argon2 y las migraciones. El build comprueba las dependencias nativas sobre el ZIP extraído. El smoke usa ese contenido con el host oficial de Functions, Azurite y PostgreSQL/PostGIS descartables; aplica migraciones sólo en esa base temporal y exige `/health` exitoso y una ejecución del timer.

Además de lint, typecheck, unitarios y build, las suites de integración verifican el adaptador, sesión, CSRF, CORS, concurrencia de reservas y almacenamiento compartido de límites contra PostgreSQL local aislado. Los envíos de correo automatizados se sustituyen por un transporte de prueba.

## Pendiente de infraestructura y validación remota

Terraform, recursos, identidades, secretos y despliegue remoto se abordan en una etapa posterior. Deben verificarse arranque en frío, conexión Neon aislada, timer, logs, identidad de cliente y flujos completos desde un preview de Vercel antes de cambiar producción. El traslado requiere coordinar el scheduler de Render y el de Azure para evitar ambos activos sobre la misma base. Render permanece disponible como reversión hasta completar esa validación.
