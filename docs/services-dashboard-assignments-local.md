# Servicios, Dashboard y asignaciones — paquete local 0070

Preparación exclusivamente local del encargo de seis mejoras. Base publicada: `b70d87fd64f33b43ef14308f08c4896008b5d305`. No se consultó ni escribió producción durante este desarrollo; no se aplicaron migraciones remotas, aceptaciones, reasignaciones, cobros, commits, push ni despliegues. Los servicios reales citados en el encargo no se usaron como datos de prueba.

## Diagnóstico y solución

1. **Detalle desde Dashboard.** El manejador operativo llamaba a `navigateOperationalService`, que cambiaba el módulo y filtraba Servicios. Ahora usa `ElaraServices.openOperationalDetail` con Dashboard como propietario. Es el mismo modal y las mismas lecturas del detalle de Servicios/Clientes, sin duplicar implementación. Conserva ruta, nodos, tarjetas y filtros; bloquea el fondo, atrapa Tab/Mayús+Tab, permite Escape y restaura foco sin desplazar. La transferencia al cierre financiero libera el bloqueo antes de delegar al componente existente. Las alertas operativas comparten el manejador.
2. **Precio en la lista.** `v_admin_service_overview` aporta el precio definitivo, pero no el previsto. Se reutiliza `service_financials.agreed_total_amount`, con lectura autorizada por lotes de hasta cien servicios, nunca una RPC de precio por fila. Pendientes/confirmados/en curso muestran el previsto actual, incluidos cero euros; completados muestran exclusivamente un definitivo válido o «Sin precio definitivo»; sin previsto muestran «Sin precio». Una lectura fallida o ambigua dice «Precio no disponible». Cancelados/no presentados/no realizados muestran la referencia existente con aviso informativo, sin inferir deuda. El detalle conserva original, previsto, definitivo, IVA, recibido y pendiente. Se mantienen los filtros financieros y sus significados; no se convierten previsiones en cobros.
3. **Modales.** Reasignación y desasignación reutilizan las clases, secciones, controles, botones, adaptación responsive y ciclo de foco de la asignación rica. No se añade otro sistema CSS. Las acciones principales son «Confirmar asignación», «Confirmar reasignación» y «Confirmar desasignación», junto a Cancelar.
4. **Procesamiento.** Se muestra «Guardando reasignación…» o «Retirando asignación…», se deshabilitan controles y se impiden envíos/cierras duplicados mientras se procesa. El éxito es breve y solo se anuncia tras respuesta válida. Los errores SQL conocidos se traducen; las respuestas inciertas bloquean reenvío y piden actualizar/revisar. No se muestran RPC, SQLSTATE ni UUID en estos mensajes. La auditoría permanece en servidor.
5. **Vehículo.** 0063 admite varias asociaciones activas; no hay una columna de vehículo predeterminado. No se inventa una ni se amplía el modelo. Una RPC de lectura devuelve solo vínculos REAL activos de conductores activos y vehículos que superan `vehicle_is_assignable` (estado, aprobación, incidencias, mantenimiento y documentos). Una única alternativa se propone automáticamente; varias exigen selección; ninguna explica que debe configurarse la asociación en Conductores/Vehículos. Cambiar conductor limpia la selección anterior. Se muestra matrícula/vehículo y ocupación observada. Una asociación elegible no reserva capacidad futura ni garantiza disponibilidad: se conservan la validación del contrato al asignar y la exclusividad de 0063 al iniciar. No se crean ni modifican asociaciones desde este formulario.
6. **Acciones y retirada.** Sin asignación actual se ofrece Asignar; con una única asignación actual se ofrecen Reasignar y Desasignar. Los estados iniciados/terminales no permiten esas operaciones. Un detalle con varias asignaciones vigentes bloquea acciones de asignación. Retirar exige motivo y confirmación; si ya estaba aceptada se advierte expresamente. La nueva operación termina la fila vigente, conserva el historial, deja el servicio por asignar y no modifica cliente, recorrido, programación o precio. Los eventos y lecturas frescas actualizan Servicios/Dashboard; la proyección ya publicada del conductor excluye asignaciones terminadas de servicios no terminales, conservando el historial terminal.

## Matriz de acciones y permisos

| Situación | Asignar | Reasignar | Desasignar | Resultado de una retirada válida |
| --- | --- | --- | --- | --- |
| Pendiente/confirmado sin asignación vigente | Sí | No | No | No aplica |
| Pendiente/confirmado con asignación pendiente | No | Sí, con motivo | Sí, con motivo y confirmación | Por asignar |
| Pendiente/confirmado con asignación aceptada | No | Sí, nueva aceptación | Sí, advertencia reforzada | Por asignar |
| Asignación que requiere reasignación | No | Sí | Sí, antes del inicio | Por asignar |
| Varias asignaciones actuales ambiguas | No | No | No | Revisión administrativa |
| En curso/completado/cancelado/no realizado | No | No | No | Operación rechazada |
| Conductor, anónimo, sesión/contexto no autorizado | No | No | No | Denegación del contrato |

La interfaz requiere contexto administrativo o superadmin. Las RPC aplican `require_admin_user`, el gate operativo y fuentes `elara_scoped`; no basta con ocultar botones. `authenticated` dispone de EXECUTE en las dos RPC nuevas; PUBLIC, anon y service_role no reciben EXECUTE. La tabla privada de recibos tiene RLS y ningún acceso directo de esos roles. No se amplían roles, Auth ni permisos de tablas existentes.

## Migración aditiva y contratos

Archivo: `supabase/migrations/20261206084811_0070_service_assignment_management.sql`.

SHA-256: `c0655ecdd385e111ca00758cbd01249682418879b3d3db27acc6a5bab53bcca8`.

Añade exclusivamente:

- `elara_private.service_assignment_receipts`: recibo inmutable por solicitud, actor, payload y resultado, sin acceso directo.
- `get_service_assignment_options(uuid)`: lectura administrativa de asociaciones elegibles; no altera disponibilidad.
- `admin_change_service_assignment(...)`: wrapper administrativo versionado para asignar, reasignar y desasignar. Reutiliza `assign_service`/`reassign_service`, sin sustituir sus definiciones.

El wrapper toma el gate operativo, bloqueo de solicitud y bloqueo del servicio; comprueba versión de `get_service_edit_context`, estado y asignación única, y bloquea la fila actual. Una solicitud repetida idéntica devuelve el recibo original; cambiar payload/actor con la misma clave falla. Una edición, aceptación o reasignación concurrente invalida la versión anterior. Si se retira o renueva una asignación de un servicio `confirmed`, primero pasa explícitamente a `pending` con historial y auditoría, conservando el trigger de confirmación. Se registra actor, motivo, solicitud y asignaciones anterior/nueva. Un fallo de auditoría revierte toda la operación.

No modifica funciones, triggers, migraciones, ACL ni políticas existentes de 0050, 0063, 0066, 0067, 0068 o 0069. Tampoco cambia el código publicado de aceptación del conductor, el formulario de efectivo ni los cálculos financieros. Las definiciones previas se comparan durante el ensayo nativo. La instalación no actualiza filas de negocio; la tabla de recibos nace vacía. `.gitattributes` preserva los bytes del nuevo SQL.

## Archivos del encargo

- `.gitattributes`
- `src/index.html`
- `src/js/services.js`
- `src/js/dashboard.js`
- SQL 0070 indicado arriba.
- `tests/services-assignment-management.local.cjs`
- `tests/services-presentation-harness.cjs`
- `tests/services-presentation.test.cjs`
- `tests/services-presentation.visual.cjs`
- `tests/service-assignment-presentation.test.cjs`
- `tests/services-admin.test.cjs`
- `tests/service-summary-modal.test.cjs`
- `tests/dashboard-presentation.test.cjs`
- `tests/dashboard-presentation.visual.cjs`
- `tests/dashboard-panels.test.cjs`
- `tests/driver-pricing-0067.test.cjs`
- `tests/service-create-wizard.test.cjs`
- Este informe.

Las pruebas antiguas que exigían navegar desde Dashboard, ofrecer Asignar y Reasignar simultáneamente o revelar errores de carga internos se adaptan al comportamiento solicitado. La fixture financiera ahora representa explícitamente la lectura por lotes; el caso fiscal 0067 mantiene una sola fila financiera por servicio.

## Validación reproducible

Dependencias ya presentes: `ELARA_PGLITE_ROOT` apunta al runtime local con PGlite/linkedom; `ELARA_SUPABASE_SDK_FILE` al SDK de pruebas existente. No se descargan ni cambian dependencias.

```powershell
node --test --test-concurrency=2 tests/*.test.cjs
node tests/services-assignment-management.local.cjs
node tests/services-presentation.visual.cjs
node tests/dashboard-presentation.visual.cjs
git diff --check
```

El ensayo nativo utiliza exclusivamente `127.0.0.1:15436`, crea una base desechable y la elimina al acabar. Ejecuta PostgreSQL 17.12 real, COMMIT, rollback por fallo inyectado y carreras entre conexiones independientes; no sustituye estas verificaciones por PGlite. Prueba retirada pendiente/aceptada, nueva asignación, reasignación al mismo y distinto conductor, motivos, versiones, idempotencia, autorización, REAL/QA, vehículo no disponible y protección de iniciado/completado. Compara tablas financieras y las definiciones anteriores. Incluye la proyección real del frontend del conductor tras retirar una asignación aceptada.

Chromium local: 34 escenarios de Servicios/formularios (edición y gestión en 320/390/768/1440; lista/detalle y regresiones en seis anchos hasta 1440) y Dashboard en 320/390/640/768/1024/1440. Comprueba límites, ausencia de desbordamiento, selección única del vehículo, Tab/Mayús+Tab, Escape, fondo, ruta y restauración del desplazamiento/foco. Las capturas son de fixtures locales; no se presentan como verificaciones de producción.

Resultados definitivos y hashes del conjunto: se registran al finalizar las ejecuciones en la sección siguiente. Evidencias ignoradas: `temp/services-integral-*.log`, `temp/services-integral-before.json` y `temp/services-integral-result.json`. La instantánea previa incluye los catorce archivos locales preexistentes y todas las migraciones anteriores; los diez archivos ajenos se preservan dentro de ese conjunto.

## Instalación futura y limitaciones

Este paquete necesita backend 0070 antes del frontend nuevo; no publicar el frontend por separado. La autorización de este encargo solo cubre preparación local.

1. Revisar diff y hashes del paquete definitivo, último commit remoto y migración 0069; detenerse ante cambios incompatibles. Repetir pruebas pertinentes y confirmar archivos ajenos.
2. Ejecutar preflight de solo lectura con el verificador financiero actualizado `scripts/qa/financial-integrity-0067.cjs`, inventario completo de asignaciones y comparación de contratos/ACL/RLS/triggers. No exigir cajas vacías ni saldos cero. Resolver cualquier inconsistencia antes de escribir.
3. Obtener respaldo fresco cifrado de producción y verificar una restauración aislada recuperable; ensayar allí 0070 y su controlador. No basta con que exista un archivo de respaldo.
4. Instalar exclusivamente 0070 dentro de una transacción con límites de bloqueo y tiempo. Comparar todas las filas históricas y financieras antes/después, así como funciones, propietarios, grants, políticas y triggers previos. Solo se admiten las dos funciones y la tabla privada nuevas. ROLLBACK ante cualquier discrepancia antes de COMMIT.
5. Tras COMMIT, repetir lecturas de integridad, confirmar historial/finanzas intactos y no usar servicios reales para probar retiradas o aceptaciones. Para pruebas de escritura usar exclusivamente la base aislada.
6. Con autorización posterior de publicación, incluir solo los archivos del encargo, generar el manifiesto con el empaquetador existente, publicar y comprobar los 58 recursos por SHA-256. No hace falta modificar el manifiesto web ni el inventario de recursos para esta implementación.
7. Verificar sesiones autenticadas de solo lectura en móvil/escritorio; actualizar datos antes de evaluar estados. El refresco de un portal de conductor ya abierto usa su mecanismo vigente; no se añade una garantía de sincronización instantánea entre dispositivos.

Antes de COMMIT la recuperación es ROLLBACK. Después de uso real no se deben borrar recibos ni reconstruir historial para volver atrás; una recuperación posterior necesita revisión específica y restauración comprobada. No se preparan procedimientos destructivos sobre datos reales. La elegibilidad del vehículo sigue sin constituir una reserva temporal futura: se preserva el alcance vigente de 0063. No se introduce una preferencia arbitraria entre varias asociaciones.

## Resultado definitivo

- Dictamen: **APTO para revisión local y solicitud posterior de instalación/publicación**. No instalado ni publicado.
- Global: **1116/1116**, cero fallos y cero omitidas.
- Específicas: **95/95**, cero fallos y cero omitidas.
- PostgreSQL 17.12: **18 escenarios nativos aprobados**, COMMIT/rollback y cinco carreras entre conexiones independientes. Cero conexiones de producción.
- Chromium: **34 escenarios de Servicios/formularios y Dashboard en seis anchos**, teclado/foco/Escape/scroll y sin desbordamientos. Capturas finales locales: `C:\Users\erick\AppData\Local\Temp\elara-phase1a-4XyjBs` y `C:\Users\erick\AppData\Local\Temp\elara-dashboard-yMhhFy`.
- Paquete local: **58 recursos**, SHA-256 `16270c68cd0edef54b7a3ac8eb6c595a631aeaaec6aff3ebe45ceedc7826b067`, construido/verificado en `dist/services-dashboard-assignments-0070-local`. El manifiesto declara la base Git y los bytes locales sin commit; no acredita publicación.
- `git diff --check` correcto. **85 archivos de referencia intactos**, incluidos los diez ajenos, los otros cuatro documentos locales preexistentes y todas las migraciones anteriores. HEAD sigue en `b70d87f`.
- La primera ejecución global detectó expectativas antiguas de navegación/acciones/errores y una fixture con dos filas financieras; se actualizaron las pruebas relacionadas. Un ensayo de empaquetado coincidió con una edición de fuente y rechazó correctamente la copia inconsistente. La ejecución global definitiva se hizo con las fuentes estables.
- Pendiente exclusivamente para una intervención autorizada posterior: preflight remoto actualizado, respaldo fresco cifrado/restaurado, instalación transaccional, publicación y verificación autenticada en producción. Ninguno se presenta como realizado aquí.
