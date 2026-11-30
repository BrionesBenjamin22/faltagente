---
id: DEPLOY-01
title: Adaptar el backend a Azure Functions conservando NestJS
status: pending
phase: deployment
depends_on: []
created_at: 2026-11-27T19:28:10-03:00
updated_at: 2026-11-30T00:00:00-03:00
started_at: null
resolved_at: null
resolution_commit: null
---

# DEPLOY-01 — Backend FaaS en Azure Functions

## Objetivo y alcance acordado

Adaptar el backend de Falta Gente para Azure Functions conservando NestJS, Express, Prisma y el monolito modular. Mantener Vercel, Neon y Brevo. Preparar primero el código y sus verificaciones; trasladar producción por etapas, después de la validación manual del usuario.

La adaptación de código está implementada y se verificó localmente con el host oficial de Azure Functions, Azurite y PostgreSQL/PostGIS descartables. El empaquetado Linux conserva las dependencias nativas de Prisma y Argon2. También se creó una Function App de validación aislada con Terraform y una rama Neon separada. Ver [implementación y operación](../../../apps/api/AZURE_FUNCTIONS.md) y [runbook Terraform](../../../infra/azure/terraform/README.md).

La etapa aislada de infraestructura y validación Azure está completada; la tarea permanece pendiente del flujo Vercel contra Azure y del traslado productivo aprobado. La validación manual confirmó health, deportes y recepción de correo Brevo. Las pruebas remotas aisladas de seguridad, auth, reservas, waitlist y timer pasaron. Producción continúa con frontend Vercel y API Render/Neon. Los commits de adaptación no representan el cierre del traslado productivo.

La preparación de las guardas productivas también está implementada y documentada: Terraform conserva la identidad de los recursos existentes y exige verificación del destino Neon, aislamiento falso desactivado y detención comprobada de Render antes de habilitar Functions. Los scripts de paquete y publicación exigen `main` integrado y limpio, manifiesto de hash, evidencia Neon reciente, tags de Key Vault concordantes y app detenida; la revisión del plan bloquea borrados y reemplazos. Estas guardas no ejecutan el cutover. No se aplicó Terraform, no se cargaron secretos, no se publicó un paquete y no se cambió `API_INTERNAL_URL`; sigue pendiente validar Vercel contra Azure y autorizar/realizar el traslado productivo.

## Avance de validación aislada (2026-11-30)

- Recursos Azure: Linux Node 22 Flex Consumption en Brazil South, máximo de dos instancias por grupo de funciones, concurrencia HTTP cuatro y pool Prisma tres. Sin instancias siempre activas.
- Terraform: state privado con Entra, versionado, retención y protección contra destrucción; validation state separado. La Function App se publica sólo después de verificar aislamiento.
- Seguridad de operación: runtime con managed identity y lectura de Key Vault/Storage; autenticación básica de publicación deshabilitada. El despliegue activo usa OneDeploy ARM desde Blob privado con SAS delegada temporal en memoria. El publicador SCM falló con reset de conexión y no se usa para publicar.
- Costo: presupuesto configurado de USD 5 al mes con alertas al 50/80/100%; no es un hard cap. La consulta CLI no confirmó la cuota regional de Student; el usuario autorizó continuar la demostración sin ampliar los límites aprobados.
- Verificación remota: health y consulta de deportes; 110 solicitudes para demostrar que encabezados de IP falsificados comparten el bucket real y reciben respuesta del throttler; pruebas automatizadas remotas de CORS, CSRF, Origin, cookies seguras, login, refresh, logout, reserva concurrente sin sobreventa, cancelación, oferta waitlist, aceptación y expiración por timer; registro, verificación y recuperación de contraseña con dos correos Brevo entregados.
- Estado manual: el usuario confirmó health, catálogo de deportes y recepción de correo. Los secretos, tokens, valores de conexión y salidas con credenciales quedan fuera de Git.
- Pendiente: probar el frontend Vercel usando Azure como API y aprobar el cambio productivo. No cambiar `API_INTERNAL_URL`, migrar producción ni mover el scheduler hasta una etapa autorizada y coordinada.

No separar dominios en microservicios ni agregar Redis, colas o una migración de proveedor de base de datos. Conservar contratos HTTP, payloads, permisos, estados y reglas de reservas.

## Diagnóstico inicial de la revisión estática

- `apps/api/src/main.ts` arranca un servidor con `listen(PORT)`; falta un entrypoint reutilizable para Functions.
- La configuración HTTP está concentrada en `configureApplication()`. Mantener `/health` fuera de `/api/v1`, además de las rutas API y OpenAPI existentes.
- Prisma es singleton por proceso y Neon ya distingue conexiones pooled para runtime y directas para administración. Debe reutilizarse la instancia caliente, no conectar y desconectar por invocación.
- La lista de espera ejecuta un intervalo de 30 segundos dentro de cada proceso. La escala a cero interrumpe esa ejecución y varias instancias duplican el trabajo periódico.
- Recuperación de contraseña inicia el envío de correo sin esperar su finalización. Una invocación FaaS no debe finalizar dejando ese trabajo crítico pendiente.
- El rate limiting mantiene contadores por proceso. Se necesita estado compartido e identificación segura del cliente detrás del proxy.
- Cookies, Origin, Fetch Metadata y CSRF dependen de preservar encabezados y cookies en el adaptador. No relajar estos controles.
- No se identificaron uploads ni otros trabajos periódicos en el runtime durante esta auditoría. Revalidar estos hechos antes de implementar, porque el código puede cambiar.

## Plan de implementación

### 1. Arranque y adaptación HTTP

- Extraer una fábrica de Nest/Express con inicialización compartida mediante una promesa por worker. Reutilizarla entre invocaciones y gestionar fallos de inicialización sin dejar una promesa rechazada permanentemente en caché.
- Mantener el arranque tradicional para Docker y desarrollo local.
- Incorporar el modelo Node.js v4 de Azure Functions y una función HTTP que delegue en Nest. Evaluar mediante prueba técnica `@h4ad/serverless-adapter` y su adaptador HTTP v4, fijando la versión revisada y verificando compatibilidad con las versiones reales de Node, Nest, Express y ESM.
- Si el adaptador no supera la prueba, informar el bloqueo antes de sustituirlo o introducir otra arquitectura.
- Configurar el host y las rutas sin duplicar prefijos. Preservar método, ruta, query, body, status, encabezados y múltiples cookies `Set-Cookie`.
- Conservar CORS restringido, Helmet, validaciones, filtros de errores y trazabilidad. Validar la IP real y los proxies confiables sin aceptar ciegamente encabezados suministrados por el cliente.
- Exigir `PORT` para el servidor tradicional, pero no para el entrypoint HTTP de Functions.

### 2. Ejecución periódica y correo

- Registrar un Timer Trigger cada 30 segundos para procesar vencimientos de lista de espera, reutilizando transacciones, hora de base y bloqueos existentes.
- Desactivar el intervalo y la pasada de arranque en el runtime Functions. Mantener el comportamiento del servidor tradicional mientras siga siendo el destino productivo.
- Probar idempotencia, solapamientos, reintentos y recuperación tras pausas; no cambiar reglas de vencimiento ni permitir sobre-reservas.
- Esperar el envío de recuperación de contraseña dentro de la invocación, con timeout y manejo seguro de errores. Mantener la respuesta genérica y revisar que contenido, estados y tiempos no incorporen una vía práctica de enumeración de cuentas.
- No agregar cola de correo en esta etapa, conforme a la preferencia del usuario.

### 3. Persistencia, límites y empaquetado

- Agregar almacenamiento PostgreSQL compartido del throttler, con incrementos atómicos, expiración y limpieza de contadores. Conservar los límites y claves funcionales existentes; incluir la migración correspondiente si requiere una tabla.
- Reutilizar Prisma por instancia caliente. Ajustar el pool y la concurrencia/escala de Functions conjuntamente, usando Neon pooled para runtime y conexión directa para migraciones.
- Mantener migraciones y seeds fuera del arranque y de las invocaciones.
- Preparar artefacto Linux con Prisma y Argon2 compatibles, configuración del host, comandos locales y ejemplos de variables sin secretos.
- No modificar el frontend salvo la configuración de destino del proxy al realizar el traslado aprobado.

## Verificación y criterios de aceptación

- Pruebas del adaptador para `/health`, `/api/v1/*`, OpenAPI, query, body, errores, encabezados y múltiples cookies.
- Pruebas de sesión, login, logout, refresh, Origin, CORS y CSRF sin degradar sus controles.
- Prueba de inicialización concurrente: una fábrica Nest y un cliente Prisma por worker caliente.
- Integración sobre PostgreSQL local descartable para reservas concurrentes, ofertas vencidas y contadores de rate limiting compartidos entre instancias.
- Pruebas de correo de recuperación: la invocación espera su finalización; timeout y fallos conservan una respuesta segura. Las pruebas automatizadas no envían correos reales.
- Ejecutar lint, typecheck, tests y build; comprobar arranque con Azure Functions Core Tools y conservar el build/arranque Docker.
- Validar en Azure arranque en frío, conexiones Neon, timer, errores y logs sin secretos; después probar los flujos completos desde Vercel.
- No dirigir suites destructivas al Neon productivo. La validación automática no sustituye la aprobación manual del usuario.

## Despliegue por etapas y reversión

1. Implementar y verificar localmente sin alterar producción. Trabajar en una rama propia, comprobar su upstream y seguir el flujo de PR del proyecto; no pushear directamente a `main`.
2. Antes de provisionar, verificar región, disponibilidad de Flex Consumption, cuotas y elegibilidad de la suscripción con créditos. Crear los recursos únicamente al ejecutar la etapa autorizada.
3. Preparar Azure Functions, Storage requerido y Application Insights. Cargar secretos en configuración segura de Azure, nunca en Git, artefactos ni frontend.
4. Validar la API Azure con una base aislada de pruebas. Ajustar memoria, concurrencia, escala y pool según los resultados y límites reales, sin afirmar costos o capacidad no comprobados.
5. Tras aprobación manual, aplicar únicamente las migraciones necesarias y coordinar la desactivación del procesamiento periódico en Render; evitar dos schedulers activos sobre producción.
6. Cambiar `API_INTERNAL_URL` de Vercel a la URL HTTPS de Azure terminada en `/api/v1`, redesplegar y comprobar cookies, CSRF, correo y flujos de negocio.
7. Mantener Render disponible para reversión hasta completar la validación. Una reversión debe coordinar el proxy y el scheduler para evitar ejecuciones duplicadas.
8. Documentar el resultado final aprobado en las áreas correspondientes y preparar commits sólo cuando el usuario lo solicite; no marcar esta tarea como terminada antes de cumplir los criterios.

## Referencias

- [Modelo Node.js de Azure Functions](https://learn.microsoft.com/en-us/azure/azure-functions/functions-reference-node).
- [Fiabilidad y tareas posteriores a la respuesta](https://learn.microsoft.com/en-us/azure/azure-functions/performance-reliability).
- [Timer Trigger](https://learn.microsoft.com/en-us/azure/azure-functions/functions-bindings-timer).
- [Plan Flex Consumption](https://learn.microsoft.com/en-us/azure/azure-functions/flex-consumption-plan).
- [Prisma en Azure Functions](https://www.prisma.io/docs/orm/v6/prisma-client/deployment/serverless/deploy-to-azure-functions).
- [Adaptador NestJS propuesto](https://serverless-adapter.viniciusl.com.br/docs/main/frameworks/nestjs).
