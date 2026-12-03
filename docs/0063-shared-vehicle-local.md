# 0063 — Vehículos autorizados compartidos y ocupación exclusiva (LOCAL)

## Estado y alcance

Preparación local, sin instalación remota ni despliegue. Migración:
`20261203085843_0063_shared_vehicle_occupancy.sql`.
Generación reproducible: `scripts/build-shared-vehicle-0063.cjs`, a partir del esquema aislado hasta 0062 y `scripts/shared-vehicle-0063-base.sql`. El generador nunca se conecta a producción. Las funciones existentes se fijan mediante MD5 de su cuerpo; cualquier divergencia detiene la instalación.

El inventario autorizado por lectura del 03/12/2026 encontró un servicio REAL pendiente, ninguno REAL en curso; QA conserva 13 completados, 2 cancelados y **1 en curso**. SRV-000017 estaba pendiente, sin asignaciones; no había vehículos REAL ni vínculos REAL activos. Es evidencia temporal: deberá repetirse inmediatamente antes de una instalación autorizada. El QA en curso no se convierte, no se completa y no genera una ocupación REAL.

## Garantías

- Unicidad parcial de `(driver_id, vehicle_id)` para vínculos activos, conservando todos los UUID y filas históricas. Estados existentes: `active`, `ended`, `cancelled`.
- Registro privado persistente `elara_private.vehicle_service_occupancies`, con FK a servicio, asignación, conductor y vehículo; ámbito, actor y fecha de adquisición/liberación y motivo.
- Índices únicos inmediatos: una ocupación no liberada por `(operation_scope, vehicle_id)` y una por servicio. El inicio no se confirma si la adquisición falla.
- Trigger de adquisición en la transición a `in_progress`, no exclusivamente en un botón/RPC. Cubre `start_driver_service` y la ruta compatible `advance_service_progress`.
- Liberación diferida al límite de la transacción, solo al abandonar `in_progress` hacia un cierre operativo legítimo con `service_closures` concordante. La etapa `finished` por sí sola no libera. Las transacciones fallidas no dejan estado, ocupación o auditoría parcial.
- Ninguna reserva por vínculo, asignación futura o aceptación. Una ocupación actual no impide asignar/aceptar otro servicio futuro.
- Cancelar normalmente en curso sigue prohibido por el trigger existente. Incidencias, sesiones, navegación, desconexión y tiempo transcurrido no liberan.
- No se modifican cuerpos de contratos financieros, cajas, Auth, roles ni ACL anteriores. Las nuevas tablas privadas no tienen DML ni SELECT directo para `authenticated`, `anon` o `service_role`; RLS permanece activa.

## Contratos y coordinación

`admin_assign_driver_vehicle` rechaza únicamente una pareja activa repetida, conservando recibos idempotentes, validaciones de persona/conductor/vehículo, firma y respuesta. `catalog-admin.js` conserva documentación, mantenimiento, incidencias y aprobación; selecciona vehículos excluyendo solamente la pareja repetida.

Un gate transaccional privado (`630063,1`) se toma antes de los bloqueos operativos en creación/cierre de vínculos, asignación/reasignación, aceptación/rechazo, inicio, progreso y finalización/cancelación. Todos los cuerpos conservan firma/OID/ACL. Evita inversiones entre las rutas actuales, incluido el bloqueo de tabla que ya utiliza el cierre de vínculos. Exige READ COMMITTED; no se mantiene un bloqueo SQL durante el viaje. Es deliberadamente conservador: serializa transacciones operativas breves de toda la flota; medir contención antes de escalar y no añadir llamadas externas dentro de ellas.

Los índices únicos son la garantía estructural, no una consulta previa de disponibilidad. `has_available_internal_driver` deja de considerar como capacidad disponible un vehículo ya ocupado; conserva el resto de la política de prioridad. Esto no es un planificador de intervalos futuros: solo existe `scheduled_start_at`, sin duración/fin previsto. Tampoco se añade aquí una nueva restricción de ocupación por conductor entre vehículos diferentes.

La lectura nueva `get_vehicle_occupancy(uuid[])` recibe hasta 200 vehículos y devuelve UUID, booleano de ocupación y servicio únicamente al administrador o al conductor titular de esa ocupación. Otro conductor autorizado puede saber que el coche está ocupado, pero no obtiene UUID del servicio, cliente ni identidad del otro conductor. Vehículos no autorizados se omiten. No se conceden permisos directos sobre la tabla privada.

## Frontend

- Administración distingue conductores vinculados/autorizados, vehículo de la asignación y ocupación actual. Se mantiene la advertencia de que estado manual/documentos visibles no garantizan disponibilidad efectiva.
- El selector de asignación informa de ocupación sin impedir programaciones futuras; el backend vuelve a comprobar al iniciar.
- `fetchDriverActiveVehicle()` ya devuelve todos los vehículos autorizados. El perfil enumera cada uno; con varios no llena un `vehicleId` implícito. Se conserva la compatibilidad singular cuando solo existe uno. Las lecturas de servicios siguen utilizando el vehículo de su asignación concreta.
- Las lecturas fallidas o un backend anterior muestran «Ocupación sin comprobar», nunca «libre». Se conservan las guardas de sesión y respuestas tardías.
- No se ha recuperado ni rediseñado «Nuevo vehículo propio».

## Recuperación administrativa excepcional — diseño, no RPC habilitada

No existe una operación de «liberar por fuerza» instalada por 0063. El estado permanece bloqueado ante información insuficiente.

El procedimiento excepcional requiere verificar identidad administrativa vigente, servicio/asignación/ocupación exactos y evidencia de que el coche ha quedado físicamente libre. Debe usar petición idempotente y comprobación de versión/UUID de ocupación, motivo y responsable. Bajo el mismo gate debe releer la situación y rechazar un objetivo cambiado o una ocupación perteneciente a otra operación.

Si el servicio realmente terminó, se documentará un cierre operativo veraz y concordante; si está interrumpido, debe definirse y autorizarse el tratamiento operacional correspondiente antes de implementar ese cierre. No reutilizar `completed`, `no_show` o `not_performed` para describir un hecho falso. Nunca crear cobros, cambiar saldos o suplantar al conductor para desbloquear. Registro de cierre, liberación y auditoría deberán confirmarse juntos. Una incidencia por sí sola no prueba liberación. Este contrato excepcional necesita revisión y autorización propias antes de habilitarse; mientras tanto, la finalización legítima existente es la vía de liberación.

## Instalación futura

1. Repetir inventario por ámbito, firmas/ACL e historial de migraciones. Revisar la composición del paquete y conservar respaldo recuperable. Ningún ajuste automático de filas históricas.
2. Detener brevemente las escrituras operativas. La migración bloquea las tablas afectadas y aborta si REAL no está sellado o existe cualquier servicio REAL en curso. No realiza backfill. Si aparecen servicios en curso, no instalar ni inventar ocupaciones: preparar un plan revisado con su estado y evidencia.
3. Mediante el procedimiento administrativo autorizado de instalación, aplicar el archivo completo en una transacción. No reejecutar 0061/0062. Verificar índices, triggers, firmas/ACL, RLS, recibos y ausencia de cambios en datos anteriores. Registrar el historial por el procedimiento del repositorio.
4. Publicar después el frontend coordinado, únicamente con autorización. Los clientes anteriores conservan sus firmas, pero sus selectores no ofrecen correctamente las relaciones nuevas.
5. Validar autenticadamente sin crear registros de prueba en producción. Reanudar las escrituras y monitorizar errores de ocupación/locks.

## Reversión

`0063-shared-vehicle.rollback.sql` restaura los cuerpos anteriores y los índices de exclusividad, **solo** si no existen servicios REAL en curso, ocupaciones vigentes ni vínculos activos incompatibles con el modelo anterior. No cierra vínculos para hacer pasar las guardas. Si ya hay compartición, se detiene: se requiere decisión operativa explícita o corrección hacia adelante.

Coordinar la reversión del frontend y una ventana sin escrituras. Conservar las ocupaciones liberadas y sus auditorías: el SQL no elimina la tabla histórica. Tras retirar los triggers, la lectura nueva rechaza el estado inactivo del contrato, de modo que no se ofrece una falsa disponibilidad. No modificar cajas, cobros ni datos Auth. La reversión está probada en bases aisladas y no se ha ejecutado remotamente.

## Validación reproducible

Con el runtime PGlite local en `ELARA_PGLITE_ROOT`, ejecutar `node --test tests/shared-vehicle-0063.test.cjs tests/shared-vehicle-ui.test.cjs`. Para concurrencia real, `node tests/shared-vehicle-0063.local.cjs` utiliza exclusivamente PostgreSQL desechable en `127.0.0.1:54433`, credenciales de fixture y una base aleatoria que elimina al finalizar. No admite una URL de producción.

Los escenarios incluyen many-to-many, duplicidad/replay, futuro sobre coche ocupado, adquisición/rechazo/liberación, ruta alternativa, rollback posterior a adquisición, cierre de vínculos, cancelación, incidencia, sesión inválida, privacidad, aislamiento QA, datos financieros idénticos y compatibilidad del estado pendiente sin asignación. Las carreras comprueban `pg_blocking_pids` entre procesos PostgreSQL diferentes: dos inicios, finalización contra inicio y creación concurrente de la misma pareja.

La prueba equivalente a SRV-000017 utiliza datos sintéticos aislados; no modifica el servicio real. Las identidades y operaciones de las fixtures existen únicamente dentro de las bases de prueba.

## Resultados locales del 03/12/2026

- Suite global: **939 PASS / 0 FAIL**, incluidos 12 casos de 0063 y 4 casos nuevos de frontend.
- PostgreSQL nativo desechable: **14 escenarios PASS**, con procesos independientes y contención comprobada. Cero conexiones de producción desde el ejecutor.
- Regresión final de catálogo y pruebas nuevas UI: **92 PASS / 0 FAIL**.
- Servicios y Vehículos: 390, 640, 768, 1024 y 1440 px, sin desbordamientos ni IDs duplicados; scroll y teclado del modal comprobados.
- Generación de migración y reversión reproducible byte a byte; paquete público local válido con 57 recursos. No se publicó.
- `git diff --check`: correcto. Los diez archivos ajenos preexistentes mantienen su SHA-256.
- Lectura remota final autorizada: SRV-000017 sigue `pending`, con cero asignaciones. No se ejecutó ninguna escritura remota, commit, push ni deploy.

Dictamen: **APTO para solicitar autorización de instalación coordinada**, sujeto al preflight actualizado, ausencia de servicios REAL en curso y revisión de los riesgos indicados. El procedimiento excepcional de recuperación sigue siendo un diseño; no hay una liberación administrativa por fuerza habilitada.

## Corrección del verificador y ensayo del reintento autorizado

El primer intento fue revertido antes del COMMIT porque el inventario permitido omitía el índice automático `vehicle_service_occupancies_pkey`. La migración no necesitaba cambios. Su SHA-256 permanece `cac58fd0dc6702e4bda351885cf2f24c4cf71be8a023e722a5c18cee612589f1` y su versión es `20261203085843`.

`scripts/qa/shared-vehicle-0063-verifier.cjs` compara el inventario completo por esquema, tabla y nombre, preserva los índices anteriores salvo los dos reemplazos aprobados y exige las definiciones exactas de los cuatro índices nuevos. La PK debe corresponder a `elara_private.vehicle_service_occupancies(id)`, estar ligada a la restricción primaria, ser única, válida, preparada e inmediata. No se admiten índices adicionales ni un índice único ordinario que suplante la PK.

Las seis pruebas de `tests/shared-vehicle-0063-verifier.test.cjs` cubren el caso correcto y el rechazo de un índice inesperado, una tabla incorrecta, una falsa PK, columnas incorrectas y un predicado alterado. En PostgreSQL desechable se restauró el respaldo cifrado actualizado y se ejecutó el mismo verificador completo del instalador, sin omitir controles: instalación y registro transaccionales, rechazo de un índice adicional, ROLLBACK con restauración íntegra del estado anterior, COMMIT y lectura posterior satisfactorios. Se comprobaron 17 contratos, las 80 tablas previas, RLS, permisos e integridad financiera/QA. El ejecutor fija las huellas del controlador y del verificador ensayados antes de instalar y antes del COMMIT.

Los 14 escenarios PostgreSQL nativos, incluidas las carreras entre procesos independientes, volvieron a pasar. Todas las escrituras de prueba se realizaron únicamente en bases locales desechables. Las evidencias privadas y los respaldos cifrados se conservan fuera del paquete público y del commit.

## Instalación autorizada del 03/12/2026

El reintento autorizado confirmó COMMIT a las 16:04 UTC y registró la versión `20261203085843` con el SQL anterior, sin modificaciones. Se verificaron antes y después del COMMIT los cuatro índices, los triggers de adquisición/liberación, las firmas y permisos previstos y la conservación de las 80 tablas anteriores. No se crearon ocupaciones, vínculos, asignaciones ni movimientos de negocio. REAL permanece activo y 0057 desactivada; las tres cajas REAL conservan saldo calculado cero, las 12 QA y las auditorías anteriores permanecen intactas. SRV-000017 continúa pendiente y con cero asignaciones.

Suite global final: **945 PASS / 0 FAIL**, incluidas las seis regresiones del verificador. Servicios y Vehículos superaron nuevamente los cinco anchos responsive. `git diff --check` correcto. El frontend coordinado mantiene un paquete público de 57 recursos; respaldos, controles privados y evidencias no forman parte del artefacto público. La recuperación administrativa excepcional sigue sin habilitarse.
