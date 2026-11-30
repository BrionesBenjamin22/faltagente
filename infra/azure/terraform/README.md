# Terraform de Azure para validación aislada

## Alcance y estado

`bootstrap/` crea una cuenta y contenedor privados para el estado Terraform con Entra ID, versionado de blobs, retención y `prevent_destroy`. `validation/` describe la Function App Linux Flex Consumption, Storage con managed identity, Key Vault con RBAC, Application Insights y presupuesto/alertas dentro del grupo existente `rg-desarrollo-cloud`.

Esto prepara y mantiene un entorno de validación aislado. No migra el frontend ni la API productivos, no modifica Vercel/Render ni toca la base productiva. La app se crea deshabilitada por defecto; habilitarla exige `isolation_verified=true` después de verificar manualmente el origen frontend y las referencias a la rama Neon aislada.

## Requisitos

- Terraform compatible con la versión fijada en `versions.tf`, Azure CLI autenticado con Entra ID y permisos para recursos, RBAC, providers y presupuesto.
- Providers requeridos previamente registrados. El preflight no los registra.
- Evidencia vigente de cuota regional y elegibilidad Flex antes de provisionar. La suscripción Student no permitió confirmar automáticamente la cuota; no se debe inferir capacidad de créditos a partir del plan Terraform.
- Una rama Neon distinta a producción y un remitente Brevo ya verificado.

No usar `terraform apply` sin revisar el plan y confirmar el destino aislado. No pasar secretos mediante `-var`, `-var-file`, shell history ni variables Terraform: Terraform puede persistir valores sensibles en state. Las credenciales de runtime se cargan desde archivos locales directamente a Key Vault mediante el script protegido, después del aprovisionamiento.

## Bootstrap del estado remoto

En una instalación nueva, antes de que exista Storage de estado, apartar temporalmente `backend.tf` para usar estado local. El archivo de backend ya versionado no debe activarse hasta crear ese Storage. Para una infraestructura existente, inicializar directamente el backend remoto y omitir este bootstrap.

Desde PowerShell, en la raíz del repositorio:

```powershell
az login
az account set --subscription <subscription-id>
Set-Location infra/azure/terraform/bootstrap
Rename-Item -LiteralPath backend.tf -NewName backend.tf.disabled
terraform init
terraform plan -var="subscription_id=<subscription-id>" -out bootstrap.tfplan
terraform apply bootstrap.tfplan
terraform output -raw state_storage_account_name
```

Revisar que el plan sólo cree los recursos de bootstrap previstos. El nombre de cuenta obtenido no es un secreto; no copiar outputs sensibles ni state a tickets. Tras verificar que el contenedor privado está disponible, migrar el estado local al backend Azure con autenticación Entra:

```powershell
Rename-Item -LiteralPath backend.tf.disabled -NewName backend.tf
terraform init -migrate-state -backend-config="storage_account_name=<state-storage-account>"
```

Confirmar la migración y comprobar `terraform state list`. El state local puede contener metadatos de infraestructura; mantenerlo ignorado y eliminar copias locales sólo después de comprobar la copia remota. No activar acceso público ni usar claves de cuenta.

## Validación aislada

Ejecutar desde `infra/azure/terraform/validation`. El backend usa el contenedor privado de bootstrap y un key separado. Obtener el nombre de Storage de estado del output de bootstrap y pasarlo sólo como parámetro de configuración del backend:

```powershell
terraform init -backend-config="storage_account_name=<state-storage-account>"
terraform validate
terraform plan `
  -var="subscription_id=<subscription-id>" `
  -var="frontend_origin=https://<approved-frontend-origin>" `
  -var="email_from=<verified-sender>" `
  -var="budget_start_date=<YYYY-MM-01T00:00:00Z>" `
  -out validation.tfplan
terraform show validation.tfplan
```

Para el primer aprovisionamiento conservar `application_enabled=false`, `isolation_verified=false` y `push_enabled=false`, salvo que la validación autorizada requiera las notificaciones push ya existentes. Revisar el plan y aplicar sólo al aprobar el resultado:

```powershell
terraform apply validation.tfplan
```

Después de crear Key Vault, cargar los secretos de runtime usando `scripts/azure-functions/load-validation-secrets.ps1`. Confirmar el nombre del Key Vault, el origen frontend permitido y que `DATABASE_URL` referencia exclusivamente el endpoint pooled de la rama aislada. Luego preparar un nuevo plan con `application_enabled=true` e `isolation_verified=true`; revisar que habilite únicamente la Function App aislada antes de aplicar. No escribir los valores secretos en tfvars ni en el plan.

El preflight opcional de cuota consume un archivo local de evidencia, que debe permanecer fuera del repositorio; no sustituye la comprobación de Azure ni inventa cuota.

## Publicación y smoke remoto

El empaquetado y smoke local están descritos en [la guía de Azure Functions](../../../apps/api/AZURE_FUNCTIONS.md). Antes de publicar, construir el ZIP, validar destino/app/Key Vault/rama Neon y verificar que SCM y FTP Basic Publishing Authentication estén deshabilitados.

El publicador CLI sólo acepta una app detenida. El publicador ARM también exige por defecto que esté deshabilitada; `-AllowEnabledIsolated` permite publicar explícitamente en la app aislada activa. Su flujo utiliza Blob privado con Entra, SAS delegada de lectura de corta duración en memoria y OneDeploy por ARM; no consultar perfiles de publicación ni habilitar autenticación básica. El publicador ARM elimina por nombre la conexión heredada `AzureWebJobsStorage` que Azure puede inyectar para conservar el acceso por identidad administrada. Tras publicar, comprobar `/health`, catálogo y los flujos aislados controlados. No registrar cabeceras, response bodies de errores, secretos ni resultados con datos personales.

No ejecutar las fixtures remotas contra producción. Las pruebas de identidad generan tráfico y consumen el bucket de rate limit; la validación de email envía correos reales y se ejecuta sólo por separado en un buzón de prueba autorizado.

## Preparación del traslado productivo

Los scripts de preparación apuntan a la Function App y Key Vault existentes; no crean recursos ni ejecutan el cambio de tráfico. Terraform admite `deployment_environment=production` únicamente para representar esos recursos existentes. Exige la identidad de destino productivo verificada, rechaza declarar la rama aislada como producción y requiere evidencia explícita de que Render y su scheduler están detenidos antes de habilitar la Function App. Revisar cualquier plan con `scripts/azure-functions/check-production-plan.ps1`; rechaza borrados y reemplazos y no aplica cambios.

La secuencia protegida futura requiere un commit completo de `main` idéntico a `HEAD` y a `origin/main`, árbol limpio y paquete Linux reconstruido con manifiesto SHA-256. La identidad de proyecto, rama, endpoint, host pooler y base Neon debe provenir de evidencia no secreta de Neon obtenida en las últimas 24 horas; los tags de Key Vault deben coincidir. Los secretos existentes se cargan desde archivos locales externos al repositorio o bajo `.runtime/`, la publicación requiere la Function App detenida y usa Entra con Blob privado/OneDeploy. No se generan credenciales ni se habilita la aplicación en este flujo. Ejecutar esos comandos requiere una etapa de traslado autorizada y coordinada. Al preparar esta etapa no se ejecutó Terraform apply, carga de secretos ni publicación; la API productiva sigue en Render y Vercel conserva su configuración actual.

## Seguridad, costes y límites

- El state y el contenedor de paquetes son privados y usan autorización Entra. El estado tiene versiones y retención; los recursos sensibles incluyen `prevent_destroy` donde aplica.
- La Function App usa identidad asignada; Key Vault restringe lectura runtime. No introducir connection strings compartidas de Storage.
- La configuración define Linux Node 22, máximo 2 instancias por grupo de funciones, concurrencia HTTP 4 y pool Prisma 3. Mantener estos valores coordinados y volver a validar ante cambios.
- El presupuesto de grupo es USD 5/mes y genera alertas al 50%, 80% y 100%. Las alertas no limitan ni detienen cargos.
- La elegibilidad Flex y la cuota de memoria regional necesitan evidencia actual de Azure. Un plan o un presupuesto no certifican cuota ni gasto final.

En esta demostración, el usuario autorizó continuar pese a que la consulta CLI no confirmaba la cuota regional de la suscripción Student. El aprovisionamiento se completó sin ampliar los valores aprobados; esta excepción no sustituye la comprobación de cuota para futuras operaciones.

## Detención y recuperación

Para pausar el entorno de validación, deshabilitar la Function App desde Azure Portal o con Azure CLI usando el nombre real obtenido del output. Verificar que `/health` deje de responder y conservar Storage, Key Vault y state para diagnóstico. No eliminar el grupo compartido ni ejecutar `terraform destroy`.

No hay rollback de producción en este runbook. Una futura migración requerirá coordinar el destino del proxy, aplicar migraciones como operación controlada y garantizar que sólo un scheduler procese waitlist. Ante una reversión futura, cambiar proxy y scheduler como una sola operación aprobada y validar health, auth, cookies, email y reservas antes de cerrar.
