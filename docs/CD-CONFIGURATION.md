# Configuración pendiente de CD

Esta guía se preparó por pedido del usuario. No se configuraron secretos ni variables remotas. La consulta de metadatos del 1 de diciembre de 2026 confirmó que el repositorio no tiene environments, variables ni secretos de Actions. El environment `production` todavía no existe.

Repositorio: `BrionesBenjamin22/faltagente`. Proyecto Vercel: `falta-gente-web`.

## GitHub: variables del repositorio

Ubicación: [Settings > Secrets and variables > Actions > Variables](https://github.com/BrionesBenjamin22/faltagente/settings/variables/actions).

| Nombre | Valor o procedencia |
| --- | --- |
| `CD_ENABLED` | `false` durante preparación. Cambiar a `true` sólo después de validar configuración, referencia inicial y pruebas. |
| `IMMUTABLE_RELEASES_ENABLED` | `true` sólo después de habilitar y comprobar releases inmutables en Settings del repositorio. La variable por sí sola no activa la función de GitHub. |

Estas dos variables se leen antes de entrar en el environment; no deben existir únicamente como variables de `production`.

## GitHub: environment production

Ubicación: [Settings > Environments](https://github.com/BrionesBenjamin22/faltagente/settings/environments). Crear `production` y restringir Deployment branches and tags a la rama `main`. En sus secciones Environment variables y Environment secrets, agregar las entradas siguientes.

### Environment variables

Todos los nombres de esta tabla están pendientes en GitHub. Los valores que se indican se obtuvieron de metadatos; no contienen credenciales.

| Nombre | Valor o dónde obtenerlo |
| --- | --- |
| `AZURE_CLIENT_ID` | Application/client ID de la identidad dedicada a CD en Microsoft Entra; no el object ID. |
| `AZURE_TENANT_ID` | Directory/tenant ID de esa identidad en Microsoft Entra. |
| `AZURE_SUBSCRIPTION_ID` | `b138db92-852c-441e-b490-7166d40a191a` |
| `AZURE_RESOURCE_GROUP` | `rg-desarrollo-cloud` |
| `AZURE_FUNCTION_APP_NAME` | `falta-gente-val-88b74fe6`; conserva su nombre histórico y ya tiene etiqueta production. |
| `AZURE_KEY_VAULT_NAME` | `fg-val-kv-88b74fe6`; ya tiene etiqueta production. |
| `AZURE_PACKAGE_STORAGE_ACCOUNT` | `faltagenteval88b74fe6`; no usar el storage de estado Terraform. |
| `AZURE_PACKAGE_CONTAINER` | `packages`; contenedor privado existente. |
| `AZURE_KUDU_STATE_BLOB` | `kudu-state-2a9f8e853ecd8a0df54fccc8ef87adada2a348329d71d2f25331312aa8850622.json`; blob de estado de la plataforma observado en `packages`. Se lee para comprobar el paquete activo; CD no debe escribirlo ni reemplazarlo. |
| `AZURE_PRODUCTION_STATE_BLOB` | Nombre reservado para el registro de CD, por ejemplo `production-state.json`. Usar el mismo en publicación y rollback. No apuntar a archivos del host de Functions ni al estado Terraform. |
| `AZURE_MIGRATION_SECRET_NAME` | `migration-check-database-url`; es el nombre del secreto, nunca su valor. |
| `AZURE_FUNCTION_HOST_ORIGIN` | `https://falta-gente-val-88b74fe6.azurewebsites.net` |
| `AZURE_PUBLIC_API_ORIGIN` | Origen HTTPS público de la API. El host Azure anterior está verificado; si se usa un dominio propio, verificarlo antes de reemplazarlo. Sin `/api/v1` ni barra final. |
| `APP_PUBLIC_ORIGIN` | `https://falta-gente-web.vercel.app` |
| `APPLICATION_INSIGHTS_NAME` | `falta-gente-val-insights-88b74fe6` |
| `PRODUCTION_NEON_PROJECT_ID` | `twilight-salad-62280349`, según evidencia previa de Neon. Confirmarlo nuevamente en Neon Console con la rama productiva. |
| `PRODUCTION_NEON_BRANCH_ID` | `br-twilight-shadow-b6zwwl3q`, según metadatos productivos de Key Vault; confirmar también en Neon. |
| `PRODUCTION_NEON_ENDPOINT_ID` | `ep-green-bar-b6uyt4o0`, según metadatos productivos de Key Vault; confirmar también en Neon. |
| `PRODUCTION_NEON_DATABASE` | `neondb` |
| `VERCEL_ORG_ID` | `team_WJj1B4t49y0EiZ8gDHCVYLtc` |
| `VERCEL_PROJECT_ID` | `prj_AS6Ymmdk5qPyIzcTAOlQyVNklv4g` |
| `VERCEL_CLI_VERSION` | `68.0.0`: versión ejecutada localmente; se comprobaron `--version`, `inspect --help` y `deploy --help`, incluidas las opciones `--prebuilt`, `--prod`, `--skip-domain` y `--json`. La autenticación y el despliegue CI real requieren la validación inicial. |

### Environment secrets

| Nombre | Dónde obtenerlo y dónde guardarlo |
| --- | --- |
| `VERCEL_TOKEN` | Generar en Vercel con el acceso mínimo al proyecto/equipo indicado y guardarlo exclusivamente como Environment secret de `production` en GitHub. No pegarlo en chat, archivos versionados ni variables públicas. |
| `NEON_API_KEY` | API key personal de una identidad Neon dedicada con acceso Viewer sólo al proyecto productivo. Guardarla únicamente como Environment secret de `production`; se usa para consultar metadata fresca del proveedor en cada ejecución. No colocarla en variables públicas ni en el JSON de evidencia. |

`GITHUB_TOKEN` lo entrega Actions automáticamente; no debe crearse manualmente como secreto.

La evidencia de Neon se genera consultando la API durante la ejecución; no cargar `PRODUCTION_NEON_EVIDENCE` ni renovar manualmente fechas de un JSON antiguo. Si la API falla o el destino no coincide, el workflow debe bloquearse. Confirmar que la organización permite una identidad Collaborator con Viewer de ese proyecto. Una project-scoped API key tiene permiso Editor, no sólo lectura: no usarla como sustituto sin una decisión explícita sobre permisos. Consultar [tipos de API keys](https://neon.com/docs/manage/api-keys) y [permisos Neon](https://neon.com/docs/manage/user-permissions).

## Azure Key Vault

Ubicación: Azure Portal > Key Vaults > `fg-val-kv-88b74fe6` > Secrets.

| Secreto | Estado observado | Preparación necesaria |
| --- | --- | --- |
| `database-url` | Existe y está habilitado. | Conservar el secreto runtime actual y sus etiquetas de destino; no copiar su valor a GitHub. |
| `migration-check-database-url` | No aparece en el inventario de secretos. | Crear mediante el proceso autorizado de administración de base una credencial dedicada de lectura para `_prisma_migrations`, apuntando al endpoint pooled productivo con TLS. Guardar su conexión sólo aquí. No reutilizar la credencial runtime ni darle DDL, escritura o permisos de seed. |

Los demás secretos runtime (`brevo-api-key`, `csrf-secret`, `jwt-secret` y `notification-process-token`) ya existen. No requieren duplicarse en GitHub para CD.

La identidad federada y sus permisos siguen pendientes: el subject OIDC debe ser `repo:BrionesBenjamin22/faltagente:environment:production`, con audiencia Azure `api://AzureADTokenExchange`. Las asignaciones Terraform requieren el object ID del service principal en `github_cd_service_principal_object_id` y únicamente el resource ID del secreto `migration-check-database-url` en `github_cd_secret_scope_ids`. Esto no configura las credenciales por sí solo. No ejecutar Terraform desde CD. CD no debe poder leer el valor de `database-url`; los metadatos runtime se consultan con Key Vault Reader. Las lecturas ARM de etiquetas usan Reader limitado a Vault y Storage. El acceso a blobs debe limitarse al contenedor `packages`, con Storage Blob Delegator en la cuenta para generar SAS de delegación de usuario; no dar acceso de datos a los contenedores del host. Ver [permisos oficiales de Key Vault Reader](https://learn.microsoft.com/en-us/azure/role-based-access-control/built-in-roles/security#key-vault-reader) y [delegación de Storage](https://learn.microsoft.com/en-us/rest/api/storageservices/get-user-delegation-key).

## Vercel

Ubicación: proyecto `falta-gente-web` > Settings > Environment Variables > Production.

Ya existen `API_INTERNAL_URL` y `NEXT_PUBLIC_API_URL` para Production. La consulta no descifró sus valores. Comprobar en Vercel que `NEXT_PUBLIC_API_URL` sea `/api/v1` y que `API_INTERNAL_URL` apunte a la API Azure terminando en `/api/v1`. El navegador consume el proxy del mismo origen; no ampliar CORS para este flujo.

## Después de cargar la configuración

La configuración por sí sola no completa la activación. Verificar la referencia inicial `v0.1.0`, procedencia de artefactos, migraciones y datos, ejecución CI de main, publicación manual inicial, smoke público y observación de diez minutos. Los pendientes de implementación y verificación se mantienen en [CD-01](tasks/pending/CD-01-releases.md).

El workflow manual `Register production baseline` usa inputs, no variables adicionales:

- `commit`: `8d54c77452b840e9fc20e733bc75c4f1bd79d211`.
- `ci_run_id`: ID de una ejecución real y exitosa de CI en `main` para ese SHA, nunca de un PR. Obtenerlo de Actions > CI > ejecución correspondiente. No inventar ni reutilizar el run de otro commit.

El registro inicial conserva el ZIP y el despliegue Vercel existentes; no reconstruye ni publica la aplicación. Se realiza durante la preparación con CD deshabilitado. Después se habilita CD y se ejecuta la primera publicación de la versión siguiente desde `main` mediante `workflow_dispatch`, con el SHA actual y su ejecución CI exacta.
