# Backend Azure Functions

## Alcance y estado

NestJS, Express y Prisma se ejecutan en Azure Functions Node.js v4. El runtime HTTP mantiene los contratos REST existentes, `/health`, `/api/v1` y OpenAPI. El arranque tradicional sigue disponible para Docker y Render. Esta integración no cambia contratos funcionales ni el destino productivo: el frontend público continúa en Vercel y la API productiva continúa en Render con Neon.

La Function App de validación está activa y aislada de producción, con una rama Neon separada. La validación manual del usuario confirmó `/health`, el catálogo de deportes y la recepción de un correo de prueba de Brevo. Las pruebas controladas confirmaron la entrega de los correos de verificación y recuperación y el consumo de sus tokens contra Azure. Las verificaciones remotas también cubrieron identidad del cliente frente a encabezados falsificados, CORS, Origin, CSRF, cookies seguras, sesiones, concurrencia de reservas, cancelación, waitlist y vencimiento por timer. Los fixtures y credenciales de esas ejecuciones no se documentan aquí.

DEPLOY-01 sigue pendiente: no se trasladó producción ni se validó el frontend Vercel contra la API Azure. No cambiar el proxy, las migraciones de producción ni el scheduler productivo como parte de las pruebas aisladas.

## Runtime y contratos

- `src/application.ts` inicializa Nest una vez por worker; los fallos de inicialización permiten reintentar.
- `src/main.ts` conserva el servidor tradicional y requiere `PORT`.
- `src/functions/index.ts` configura `FALTA_GENTE_RUNTIME=azure-functions` antes de cargar el runtime Node.js v4.
- HTTP preserva rutas, métodos, query, body, status y encabezados, incluidas múltiples cookies `Set-Cookie`; el body está limitado a 100 KiB.
- Cookies, CORS restringido, Origin, CSRF, Helmet, permisos y rate limits continúan activos.
- En Azure, producción exige `client-ip` validado y descarta `x-forwarded-for` suministrado por el cliente. No se debe cambiar esta confianza de proxy sin volver a probar identidad y rate limiting.
- El Timer Trigger ejecuta vencimientos de waitlist cada 30 segundos. El runtime Functions desactiva el intervalo y la pasada inicial del servidor tradicional.
- Recuperación de contraseña espera el envío del email y conserva una respuesta genérica.
- El procesamiento de notificaciones push mantiene su ruta interna protegida. Esta adaptación sólo agenda vencimientos de waitlist.

## Persistencia y configuración

Las migraciones compartidas del throttler deben estar aplicadas antes de usar cualquiera de los runtimes. Migraciones y seeds no se ejecutan al iniciar ni durante invocaciones. Prisma se reutiliza por worker; `DATABASE_CONNECTION_LIMIT` acepta entre 1 y 20 conexiones y usa 3 por defecto. Coordinar pool y concurrencia con los límites de instancias. Neon usa conexión pooled en runtime y conexión directa para administración.

La Function App obtiene configuración sensible mediante referencias a Key Vault y managed identity. La identidad de runtime recibe acceso de lectura a secretos y rol de datos de Storage para host y lease del timer; la identidad de operación tiene permisos acotados para despliegue. No usar perfiles de publicación, claves de cuenta compartidas ni imprimir valores de configuración. `local.settings.json`, `.env.azure-validation.local`, archivos bajo `.runtime/`, estados/planes Terraform y paquetes no son archivos versionables.

## Empaquetado y comprobaciones locales

Desde la raíz, con Docker disponible:

```powershell
powershell -NoProfile -File scripts/azure-functions/package-path.test.ps1
powershell -NoProfile -File scripts/azure-functions/package.ps1
powershell -NoProfile -File scripts/azure-functions/smoke.ps1
```

El empaquetador construye para Linux y Node 22 usando el lockfile congelado, dependencias de producción hoisted y binarios nativos de Prisma y Argon2. Retira enlaces de dependencias que Azure no puede resolver y comprueba que no queden enlaces simbólicos. El ZIP se genera bajo `artifacts/` y no se versiona. El smoke ejecuta el host oficial con Azurite y PostgreSQL/PostGIS descartable, aplica migraciones sólo a esa base y comprueba `/health` y el timer.

Las suites automatizadas de la API sustituyen el transporte de email por memoria. No ejecutar las pruebas controladas de email como parte de `pnpm test`.

## Scripts de validación Azure

Los comandos Azure remotos son explícitos y apuntan sólo al entorno aislado. No ejecutar sobre producción.

- `preflight.ps1` comprueba suscripción, grupo, providers ya registrados, región/runtime, permisos y evidencia de cuota opcional. Sin evidencia comprobable indica `ReadyToProvision = false`; no inventa cuotas ni registra providers.
- `load-validation-secrets.ps1` acepta archivos individuales fuera del repo o dentro de `.runtime/`, exige la rama y endpoint aislados y carga valores en el Key Vault correspondiente. No acepta una URL directa como conexión runtime y no muestra los valores.
- `publish-validation.ps1` usa el mecanismo CLI con identidad Entra, verifica Flex Linux y autenticación básica de SCM/FTP deshabilitada y sólo publica con la app detenida.
- `publish-arm-validation.ps1` permite por defecto publicar sólo con la app deshabilitada; requiere `-AllowEnabledIsolated` para publicar en la Function App aislada activa. Usa ZIP en Blob privado, SAS de sólo lectura con vencimiento breve y token ARM en memoria; los errores HTTP se suprimen para evitar filtrar credenciales. Elimina por nombre la conexión heredada `AzureWebJobsStorage` que Azure puede inyectar, conservando la configuración por identidad administrada necesaria para el timer.
- Antes de usar scripts de validación con escritura, se verifica en Azure que la app, Key Vault y metadatos del secreto de base sigan etiquetados como `validation` y apunten a la rama aislada aprobada. Esto también bloquea las suites si la app existente ya fue promovida.
- `live-validation.ps1` comprueba readiness, salud, catálogo y, con `-TestClientIdentity`, ejecuta el probe de encabezados falsificados y límites. Puede consumir el bucket de rate limit; esperar que venza su ventana antes de probar manualmente.
- `full-flow-validation.mjs --apply --url <azure-validation-origin> --branch-id <isolated-branch-id>` crea fixtures sólo después de validar el origen Azure y las dos conexiones Neon exactas. Usa contraseñas aleatorias, no imprime cookies/tokens/conexiones, preserva fixtures para auditoría y revoca las sesiones al terminar.
- `email-flow-validation.mjs --apply` es una prueba controlada separada que envía correos reales vía Brevo al buzón autorizado y comprueba registro, verificación, recuperación y revocación. Requiere los archivos locales de secretos; no agregar destinatarios ni hacerla parte de CI.
- `deployment.test.ps1` y `full-flow-validation.test.mjs` prueban rechazos de destino, aislamiento, manejo de credenciales y sanitización sin llamadas Azure ni emails reales.

La preparación para un futuro traslado productivo está separada de los comandos de validación. `package-production.ps1` sólo empaqueta un commit completo de `main` que coincide con `HEAD` y `origin/main`, con árbol limpio, y registra el SHA-256 del ZIP. `load-production-secrets.ps1` y `publish-production.ps1` requieren evidencia no secreta reciente obtenida de Neon, metadatos de Key Vault coincidentes, recursos existentes etiquetados `production` y la Function App detenida. La publicación usa Entra, Blob privado y OneDeploy ARM; la Function App permanece detenida. `check-production-plan.ps1` inspecciona el plan Terraform sin aplicarlo y rechaza borrados o reemplazos. Estas herramientas preparan y protegen operaciones futuras: no se ejecutó el traslado, no se cambió el proxy de Vercel y producción continúa en Render/Neon. Ver [DEPLOY-01](../../docs/tasks/pending/DEPLOY-01-azure-functions.md) y el [runbook Terraform](../../infra/azure/terraform/README.md).

No guardar en documentación, argumentos persistidos, logs compartidos o artefactos URLs de base de datos, SAS, tokens, claves, cookies, contraseñas ni destinatarios personales.

## Infraestructura y operaciones

### CD coordinado

El flujo de CD usa `publish-production.ps1` para actualizar la Function App productiva activa, verifica la finalización de OneDeploy y registra evidencia del despliegue. Esto reemplaza el requisito anterior de mantenerla detenida en ese publicador; los scripts de validación aislada conservan sus propias restricciones. No se ejecutan migraciones ni seeds productivos desde CD. El paquete, checksum y manifiesto vinculan la API con la versión web. Consultar [CD](../../docs/CD.md) y [los pendientes de activación](../../docs/tasks/pending/CD-01-releases.md). La existencia del pipeline no acredita un traslado ni una publicación remota.

Consultar [el runbook Terraform de validación](../../infra/azure/terraform/README.md) para bootstrap de estado privado, inicialización/migración del estado remoto, configuración sin secretos, plan/aplicación aislada y restricciones de publicación. La infraestructura creada para validación usa Flex Consumption Linux en Brazil South, Node 22, 2 instancias máximas por grupo, concurrencia HTTP 4 y pool Prisma 3. El presupuesto configurado es de USD 5 al mes con alertas al 50/80/100%; Azure no impone un tope de gasto. No se confirmó la elegibilidad/cuota de créditos Student.

Para validar manualmente: comprobar `https://falta-gente-val-88b74fe6.azurewebsites.net/health` y consultar `/api/v1/sports`. Los scripts controlados ejercitan registro, verificación y recuperación directamente contra Azure. La validación del frontend Vercel contra Azure corresponde a la etapa de traslado autorizada y coordinada; el frontend público sigue usando Render.

En caso de incidente aislado, detener o deshabilitar primero la Function App desde Azure Portal o CLI con el nombre obtenido de Terraform y conservar la rama Neon de validación hasta concluir el análisis. No ejecutar comandos de rollback Terraform a ciegas ni borrar el estado. El procedimiento de producción y rollback requiere una decisión posterior que coordine proxy, migraciones y scheduler; no se ejecuta aquí.
