# 0074 — Asignación inicial opcional: preparación LOCAL

Fecha: 07/12/2026, Europe/Madrid. Base: `ad2100627c933322dc7b661ce6fb94926d3694d9`. Encargo posterior a `service-create-optional-assignment-audit.md`; la decisión del propietario de advertir a menos de 30 minutos sustituye la cuestión de agenda pendiente en aquella auditoría.

No se ha consultado ni modificado Supabase de producción. No hay commit, push ni despliegue. Esta documentación describe una migración y frontend locales que todavía requieren autorización de instalación/publicación.

## Reutilización y comportamiento

Se mantiene el modal operativo «Nuevo servicio», su formulario único y los cinco pasos. El paso 3, antes exclusivamente informativo, contiene ahora «Asignación inicial (opcional)». No se añade otro formulario ni se utiliza el flujo antiguo de demostración.

- Conductor vacío por defecto. Sin conductor, vehículo deshabilitado y no obligatorio: alta con cliente, itinerario y precio previsto opcional, estado persistido `pending`, visible «Por asignar»; se conserva la asignación posterior.
- Solo se ofrecen conductores internos habilitados con persona activa, usuario y rol conductor vigentes, y al menos un vehículo con vínculo activo y operativo. La lectura y la escritura validan estos requisitos en backend. La preferencia available/unavailable no se convierte en un veto nuevo de agenda.
- Seleccionar conductor reutiliza el manejador compartido de selección de vehículo. Uno válido se propone; varios requieren elección explícita; ninguno impide una asignación inválida y se explica cómo retirar la selección o configurar el vínculo. Si no se pueden leer opciones o no hay elegibles, se explica y sigue siendo posible crear sin conductor.
- Alta con conductor y vehículo: una única escritura RPC, asignación `pending_acceptance`, visible «Por aceptar». El resultado informa «Pendiente de aceptación». Nunca se acepta en nombre del conductor.
- Se conserva la selección en el resumen y el precio previsto separado del precio definitivo y del efectivo. No se toca el portal Conductor: recibe la asignación vigente y utiliza la aceptación versionada existente.
- El alta mantiene su semántica horaria vigente: `datetime-local` en la zona del navegador, convertido a UTC. Advertencia y resumen muestran Europe/Madrid. No se cambia silenciosamente la interpretación del alta por este encargo.

## Política exacta de advertencia

La consulta compartida usa diferencia absoluta entre **instantes**, no comparación de cadenas ni de horas del mismo día. Intervalo abierto: `inicio - 30 min < otro inicio < inicio + 30 min`.

- Mismo instante: advertencia, separación 0 minutos.
- Separación menor de 30 minutos, antes o después: advertencia.
- Exactamente 30 minutos: sin advertencia.
- Cruce de medianoche y diferentes offsets: se comparan los instantes timestamptz; se presentan fecha y hora Madrid.
- Solo servicios REAL no eliminados en `pending`, `confirmed` o `in_progress`, con asignación del conductor vigente, `ended_at IS NULL`, en `pending_acceptance`, `accepted` o `reassignment_required`. Se excluyen asignaciones rechazadas, expiradas, terminadas y sustituidas; servicios terminales y el propio servicio cuando se asigna/reasigna uno existente.
- Devuelve referencia, identificador, instante y separación en minutos; la presentación redondea fracciones a dos decimales. No calcula una duración del traslado ni una reserva de agenda.

Texto: «Posible solapamiento: este conductor tiene otro servicio programado con menos de 30 minutos de diferencia. Comprueba su disponibilidad antes de continuar». Se añade referencia, fecha/hora Madrid y separación. La advertencia tiene región de estado accesible; no deshabilita Guardar, no exige excepción ni cambia prioridades.

La asignación y reasignación operativas no tenían esta advertencia equivalente: ahora utilizan la misma consulta y formateador. No se modifica la excepción existente de prioridad interna para colaboradores externos en la asignación posterior; el nuevo paso de alta no ofrece externos.

La advertencia se recalcula al cambiar conductor o fecha/hora de alta. Un contador de petición y controles de sesión/formulario descartan respuestas tardías. Si falla la lectura, se informa explícitamente de que no pudo comprobarse la proximidad, sin bloquear ni simular disponibilidad.

## Vehículo compartido y ocupación

No se añade ninguna exclusión SQL por horarios. El mismo vehículo admite vínculos y asignaciones administrativas a distintos conductores y servicios próximos, incluso con advertencia. La ocupación actual no se usa como veto general a reservas futuras.

Se mantienen sin reescribir el gate `(630063,1)`, READ COMMITTED, índices de ocupación de 0063, adquisición al iniciar y liberación al cierre legítimo. Asignar o aceptar no adquiere ocupación. Dos inicios reales simultáneos con el mismo vehículo siguen sin poder confirmarse. Un servicio en curso no se libera por crear otra reserva.

## Migración, RPC y permisos

Archivo generado mediante `supabase migration new 0074_service_initial_assignment`, después de comprobar que 0073 era la última numeración local:

`supabase/migrations/20261207114647_0074_service_initial_assignment.sql`

SHA-256: `fed5662228210aa0ac73ed79247950b9e133a5db6417d6ffc5a695147d714f33`.

Firmas:

```sql
public.get_initial_service_assignment_options() returns jsonb
public.get_service_assignment_warnings(
  p_driver_id uuid, p_scheduled_start_at timestamptz,
  p_excluded_service_id uuid default null
) returns jsonb
public.get_initial_service_creation_receipt(p_request_key uuid) returns jsonb
public.admin_create_service_with_optional_assignment(
  p_request_key uuid, p_customer_id uuid, p_service_type text,
  p_scheduled_start_at timestamptz, p_itinerary jsonb,
  p_passenger_display_name text default null,
  p_passenger_phone text default null, p_notes text default null,
  p_agreed_total numeric default null,
  p_driver_id uuid default null, p_vehicle_id uuid default null
) returns jsonb
```

Endpoints SECURITY DEFINER con `search_path=pg_catalog`, autorización administrativa y ámbito REAL explícitos, objetos cualificados. EXECUTE únicamente a `authenticated`; revocación explícita de PUBLIC, anon y service_role. El contexto administrativo se exige también dentro de la función: autenticación no equivale por sí sola a autorización. Se conserva todo ACL anterior.

Nueva tabla privada `elara_private.service_initial_assignment_requests`: clave `(actor_id,request_key)`, payload completo, resultado y fecha de registro. RLS habilitada, sin permisos directos a roles de API. No se amplían políticas/privilegios de tablas existentes. La lectura de recibo solo devuelve el resultado del actor autorizado y de esa clave, nunca el payload privado.

### Atomicidad e idempotencia

1. Gate de vehículo y administrador REAL; READ COMMITTED. Bloqueo asesor de clave 0074 por actor.
2. Recibo existente: payload idéntico devuelve resultado original; payload distinto se rechaza. La clave abarca itinerario, pasajero, precio y selección de conductor/vehículo.
3. Locks en orden de dominios: gate → 0074 → 0066 → 0062 → contratos anidados. Se rechazan claves previamente consumidas por altas legacy; no se adjunta una asignación a un servicio histórico.
4. Sin precio se delega en 0062; con precio, en 0066. No se hace DML manual de ficha financiera desde la RPC nueva ni desde frontend.
5. Si hay selección, delegación a `admin_change_service_assignment` de 0070 con versión recién leída y acción assign. Esa función reutiliza `assign_service` de 0063. Clave hija determinista MD5(UUID de solicitud + actor + dominio específico), estable para la misma operación; no se regenera en un reintento.
6. Resultado: `service_id`, `human_code`, `assignment_id` o null, `assignment_status` o null, `operational_status=pending`. Auditoría compuesta correlacionada con la solicitud más auditoría de dominio existente.
7. El recibo nuevo se escribe en la misma transacción. Error de asignación, incluso diferido al COMMIT, revierte creación, ubicaciones, precio/recibos anidados, asignación y auditoría. No hay captura para devolver éxito parcial ni compensación borrando servicios después.

No se alteran las firmas ni cuerpos anteriores de 0050, 0063, 0066–0073. La migración solo añade tabla y funciones: no realiza backfill ni DML sobre servicios históricos.

### Respuesta incierta

Se conservan los bloqueos existentes contra doble envío. Antes de escribir se congela la clave y payload en un diario de `sessionStorage` asociado al usuario/sesión/contexto (con memoria como soporte del entorno de prueba sin Storage). No contiene credenciales; puede contener el borrador operativo necesario para repetir exactamente la solicitud. Se borra al confirmar una respuesta válida o ante rechazo definitivo con código; no se borra ante transporte incierto.

Ante incertidumbre, Guardar queda bloqueado y aparece «Comprobar creación anterior». Al reabrir el formulario, el diario vuelve a bloquear una nueva creación. La recuperación consulta primero el recibo de la misma clave; si existe, recupera el servicio sin segunda escritura; si no, repite únicamente la RPC con el payload y clave congelados, no con los valores editados del formulario nuevo. Si el primer servidor sigue ejecutando, los locks y recibos serializan ambos intentos. No se considera que «no encontrado» autorice una clave nueva.

Cambios de sesión/contexto impiden continuar con la operación en vuelo. No hay suplantación ni service_role. Un cambio confirmado seguido de fallo de refresco se presenta como guardado y se pide actualizar, conservando el bloqueo contra repetición.

Límite: `sessionStorage` depende de la pestaña y sesión del navegador. Cerrar definitivamente la pestaña/borrar almacenamiento puede perder el diario: ante una respuesta incierta no se debe iniciar otro alta a ciegas; revisar primero el listado/auditoría con administración. No se promete deduplicación de dos reservas intencionalmente creadas con claves diferentes en pestañas independientes.

## Validación local

Los resultados definitivos y el inventario se registran en `temp/0074-final-inventory.json`. Evidencias y logs no forman parte del frontend público.

- Pruebas específicas: `temp/0074-specific-verified.log` (71 pruebas de alta, asignación, formulario y recuperación).
- Suite global completa final: **1214/1214 aprobadas, cero fallos, cancelaciones u omisiones.** `temp/0074-global-verified.log`, sin exclusiones. Los ensayos globales preliminares fueron interrumpidos deliberadamente al corregir mensajes/carga; no se presentan como validaciones completas.
- PostgreSQL nativo: `tests/service-initial-assignment-0074.local.cjs`, log `temp/0074-native-definitive.log`. Base desechable aleatoria `elara_0074_*` en loopback fijo `127.0.0.1:15436`, PostgreSQL 17.12. Fixture con contratos hasta 0073, ninguna conexión de producción. Dos conexiones independientes para carreras y COMMIT real; no se sustituye por simulación. Resultado: 33 escenarios aprobados.
- Se comprueban casos con/sin conductor, precio ausente/presente/inválido, elegibilidad interna/externa/usuario/vehículo/vínculo, warnings 0/29/30 minutos/medianoche/exclusión histórica, replay, clave legacy, ACL/RLS/QA, aceptación nueva y obsoleta, rollback diferido y ocupación real.
- Se comprueba que la instalación conserva todas las definiciones/ACL preexistentes y los datos iniciales; después de los escenarios, que los registros operativos y financieros preexistentes de la fixture mantienen su contenido. No se realizan operaciones con SRV reales de producción.
- Chromium: 34 escenarios ampliados; lista/formularios a 320/390/640/768/1024/1440 px, selección automática, warning con referencia Madrid, etiquetas, Tab conductor→vehículo, foco, scroll y ausencia de desbordamiento. Evidencias `temp/0074-evidence/`, en particular `1440-initial-assignment.png` y `320-initial-assignment.png`. Ensayos aislados, no comprobación autenticada de producción ni teléfonos físicos.
- `git diff --check` y verificación de integridad contra `temp/service-create-0074-before.json`. No se modifica `.gitattributes` ni configuración global de Git. Antes de una publicación futura se deben conservar los blobs originales y repetir comprobación de checkout.

Las expectativas antiguas se adaptan por razones funcionales: el wizard conserva cinco pasos y suma solo dos controles opcionales; el texto «asignar después» se sustituye por la sección aprobada. El harness distingue la nueva lectura de warnings de escrituras, y la prueba de error consulta la región de resultado específica, ya que ahora existe otra región de estado accesible para advertencias. No se eliminan garantías de asignación ni de excepción de prioridad. El harness de `service-customer-create.test.cjs` reconoce ahora la lectura de opciones antes de su stub de escrituras: de otro modo sus pruebas de respuesta diferida esperaban indefinidamente durante la apertura. Sus 14 pruebas completas pasan sin cambiar las comprobaciones del alta de cliente ni su código funcional.

## Paquete y procedimiento posterior

Implementación: `src/js/services.js`, `src/css/pages.css`; migración nueva 0074. Pruebas existentes: `service-customer-create.test.cjs`, `service-create-wizard.test.cjs`, `services-admin.test.cjs`, `service-assignment-presentation.test.cjs`, `services-presentation.visual.cjs`. Pruebas nuevas: `service-initial-assignment.test.cjs`, `service-initial-assignment-0074.local.cjs`. Documentación: este informe. Total: 11 archivos. Auditoría previa y otros trabajos locales se preservan.

Para una instalación/publicación **posterior y autorizada**:

1. Congelar inventario y hashes; revisar diff, clave de migración, base remota y ausencia de deriva. Confirmar remotamente que la última migración sea 0073 y las firmas/definiciones/ACL de dependencias coincidan con la versión ensayada; no asumirlo por el estado local.
2. Ejecutar preflight vigente de servicios/asignaciones/libro financiero, compatible con cajas reales no vacías; capturar huellas de solo lectura y conservar servicios históricos. Respaldo fresco cifrado y restauración verificada antes de DDL.
3. Instalar exclusivamente 0074 con su transacción y timeouts. Sin pruebas de escritura en servicios reales; ante error, rollback y detenerse. Comprobar firmas, owner, ACL, RLS de tabla nueva y contratos anteriores; comparar huellas previas/posteriores.
4. Solo con backend comprobado, preparar un commit limitado a los 11 archivos, verificar blobs/checkout limpio y paquete de 58 recursos; push normal y Pages success con un único artefacto. Contrastar SHA-256 de recursos y comprobar el modal autenticado de solo lectura en escritorio/móvil.
5. No probar altas/asignaciones reales automáticamente. Primera utilización real, pruebas de teléfonos físicos y cualquier prueba controlada posterior requieren su contexto/autorización correspondiente.

Si una instalación transaccional falla, no queda DDL ni DML parcial. Si después de COMMIT se retira el frontend, el frontend anterior sigue siendo compatible con las RPC previas. No eliminar recibos, auditoría ni objetos nuevos automáticamente si ya se utilizaron: se perdería recuperación/trazabilidad. Cualquier reversión posterior debe inventariar usos y preservar esos datos.

Riesgos residuales: advertencia orientativa sin reserva/estimación de duración; carreras resueltas por validación del servidor, no por el selector; almacenamiento de borrador en la pestaña para recuperación; semántica horaria original del alta conservada; dispositivos físicos aún no comprobados. Ninguno autoriza modificar contratos o datos reales fuera de este alcance.


## Resultado definitivo

**APTO LOCAL para solicitar autorización de instalación y publicación.** 71/71 específicas, 1214/1214 globales, 33 escenarios PostgreSQL nativos y 34 escenarios Chromium aprobados. Los 485 archivos previos fuera del alcance conservan sus bytes; el archivo adicional de pruebas de cliente incrustado pertenece a la regresión del wizard, sin cambios funcionales en Clientes. Los 11 archivos del paquete se comprueban por SHA-256, blobs de índice aislado y checkout equivalente a Actions; paquete local de 58 recursos verificado. Staging real vacío y HEAD sin cambios. No hay commit, push, despliegue, consultas ni escrituras de producción.
