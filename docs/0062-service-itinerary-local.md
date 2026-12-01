# 0062 — Itinerario REAL de nuevos servicios (preparación local)

Preparación local validada el 30/11/2026. Instalación de producción autorizada y confirmada el 01/12/2026, documentada en `docs/0062-installation-result.md`. No se crearon servicios de producción ni registros de prueba.

## Contrato y alcance

Migración: `supabase/migrations/20261130212801_0062_admin_service_itinerary.sql`.

RPC nueva: `public.admin_create_service_with_itinerary(p_request_key uuid, p_customer_id uuid, p_service_type text, p_scheduled_start_at timestamptz, p_itinerary jsonb, p_passenger_display_name text default null, p_passenger_phone text default null, p_notes text default null)`.

Devuelve la misma identidad `{service_id,human_code}` de `create_service`. No altera ninguna función anterior. Recibe un array de 2 a 22 objetos con `location_type`, `sort_order`, `address` y `label` opcional. Origen 0, paradas 1…N y destino N+1. Dirección obligatoria (máximo 2.000 caracteres), nombre opcional (máximo 3.000). Se recortan espacios exteriores; si falta nombre, `label = address`. La presentación evita repetir textos coincidentes. Se rechazan paradas intermedias con direcciones iguales tras normalizar mayúsculas y espacios; los extremos pueden coincidir para viajes de retorno.

El asistente conserva los cinco pasos y permite añadir, editar y eliminar únicamente paradas del borrador, en orden de inserción; máximo 20. No permite editar itinerarios guardados. La tarifa, asignación, aceptación, cierre, cobros y liquidaciones conservan sus contratos.

## Seguridad y atomicidad

- `require_admin_user()` antes de validar o recuperar recibos; ámbito REAL habilitado y cliente REAL activo/nuevo comprobados explícitamente.
- `SECURITY DEFINER`, propietario postgres, `search_path=pg_catalog`, referencias calificadas; EXECUTE solo para authenticated, sujeto a autorización de aplicación. Ningún permiso directo de escritura nuevo sobre ubicaciones.
- Reutiliza `create_service` y sus validaciones, auditoría, estado pendiente e inicialización financiera. La migración detiene la instalación si cambia el cuerpo esperado de ese contrato o faltan las protecciones de ámbito.
- Desplaza el destino recién creado antes de insertar las paradas para respetar el índice único inmediato `(service_id,sort_order)`. No elimina ubicaciones ni modifica servicios históricos.
- La llamada completa es una transacción: ubicación, auditoría o clasificación fallidas revierten servicio, ubicaciones, finanzas, contador y recibo.
- Recibo privado por actor/UUID y bloqueo transaccional serializan solicitudes iguales. Mismo UUID y carga: devuelve el resultado original; carga distinta: 23505. La tabla privada tiene RLS y ningún acceso API. No se usa para consultar ni reparar altas antiguas.
- La interfaz mantiene un UUID por formulario y bloquea dobles envíos. Ante transporte incierto o respuesta inválida, bloquea el reenvío y exige revisión mediante lecturas. Reabrir otro formulario genera otra solicitud: nunca debe utilizarse como recuperación automática de una respuesta incierta.
- El conductor obtiene ubicaciones mediante SELECT sujeto a RLS, en lotes de hasta 100 IDs previamente devueltos por su overview autorizado; rechaza filas fuera del lote y resultados de un contexto invalidado. No se modifican RLS ni el overview.

## Validación reproducible

Usar los runtimes locales de pruebas existentes; `ELARA_PGLITE_ROOT` apunta al directorio con PGlite/linkedom. `ELARA_SUPABASE_SDK_FILE` apunta al SDK de prueba local. Ninguna prueba usa credenciales de producción.

```powershell
node --test tests/service-itinerary-0062.test.cjs
node --test tests/services-admin.test.cjs tests/service-create-wizard.test.cjs tests/services-presentation.test.cjs tests/operational-data.test.cjs tests/driver-price.test.cjs
node tests/services-presentation.visual.cjs
$files = @(rg --files tests -g '*.test.cjs')
node --test --test-concurrency=2 @files
git diff --check
```

`tests/service-itinerary-0062.local.cjs` utiliza exclusivamente PostgreSQL desechable en `127.0.0.1:54432`, con credencial de fixture fija. Crea y elimina una base propia de nombre aleatorio. Verifica bloqueo real entre dos backends independientes, creación única por reintento y rechazo de cargas distintas. Nunca acepta una URL remota.

Las pruebas SQL cubren 0/1/3/20 paradas, entradas inválidas, nombres opcionales, orden, rollback provocado en ubicación/auditoría, permisos y RLS de conductor propio/ajeno, aislamiento QA, REAL desactivado, compatibilidad de create/update y conservación de caja/movimientos/cobros/liquidaciones e identidades. Las pruebas DOM cubren edición/eliminación del borrador, duplicados, resumen, escape de texto, lectura acotada y presentación administrativa/conductor. Chrome local recorre cinco pasos y comprueba scroll y ausencia de desbordamiento en 390/640/768/1024/1440 px, sin ejecutar escrituras RPC.

Resultados locales del 30/11/2026: suite global 902 PASS / 0 FAIL; comprobación SQL final 12 PASS / 0 FAIL, incluida ejecución con rol authenticated y contexto administrativo; dos casos de concurrencia nativa PASS; cinco anchos Chrome PASS, con botones dentro de sus contenedores y scroll accesible; `git diff --check` con salida 0. Se inspeccionaron capturas de móvil y escritorio. El contenedor y las bases desechables se retiraron al finalizar. Registros locales ignorados: `temp/itinerary-global-tests.log`, `temp/itinerary-sql-final.log`, `temp/itinerary-native.log`, `temp/itinerary-visual.log`. SHA-256 de la migración: `8788a84822eef257460043dc8e02181f3d6c61b538733975a3a00a31631576cd`.

## Instalación posterior, sujeta a autorización

1. Revisar divergencias y definiciones reales de dependencias, esquema, índices, roles y guards contra las comprobaciones locales. Confirmar que 0057 sigue desactivada. No asumir que pasar pruebas locales autoriza una instalación.
2. Respaldar el estado y registrar hashes de migración, frontend y paquete público. Revisar el plan de migración remoto y su numeración: las migraciones anteriores del repositorio usan prefijos históricos y esta nueva usa la versión temporal generada por CLI. No ejecutar un push global sin reconciliar el historial instalado.
3. Instalar exclusivamente esta migración en una transacción administrativa válida; sus comprobaciones deben pasar sin modificarlas para sortear una discrepancia. No ejecutar provisiones ni servicios de prueba reales.
4. Verificar por lecturas definición, ACL, RLS de recibos y ausencia de cambios históricos. Recargar el esquema RPC de PostgREST mediante el procedimiento autorizado del entorno si fuera necesario y comprobar su disponibilidad antes de publicar frontend.
5. Publicar frontend y pruebas mediante el workflow reproducible habitual, con autorización independiente. Backend primero: no hay fallback silencioso a `create_service`, que perdería las paradas.
6. Validación autenticada de apertura, borrador, detalle y conductor con datos autorizados existentes; no crear servicios reales para probar.

## Reversión y riesgos residuales

Si falla la instalación, la transacción SQL revierte íntegramente. Si se detecta un error posterior, detener nuevas altas por esta acción y recuperar el frontend aprobado anterior; revocar EXECUTE de la RPC nueva mediante una intervención explícitamente autorizada. Conservar recibos y todos los servicios/ubicaciones/auditorías creados. No borrar la tabla privada, no eliminar paradas, no modificar create/update ni revertir datos financieros para retirar la interfaz.

Pendientes para instalación: revisión de divergencias reales, orden/versionado del historial de migraciones, disponibilidad en PostgREST y validación autenticada tras autorización. Los recibos contienen datos operativos del itinerario y requieren el mismo tratamiento de acceso y retención que el servicio. El límite de 20 y el rechazo de direcciones intermedias repetidas son reglas nuevas documentadas; no alteran registros históricos.
