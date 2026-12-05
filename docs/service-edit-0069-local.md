# 0069 — Reprogramación segura tras 0068 (solo local)

## Diagnóstico confirmado

Se reprodujo en **PostgreSQL nativo 17.12**, conectado exclusivamente a `127.0.0.1:15436`, mediante contratos originales hasta 0068 y una base desechable. Se creó un servicio sintético con precio previsto de 45 EUR y horario 23:45 Europe/Madrid; se aceptó y se reasignó con las RPC existentes, confirmando cada transacción. Se intentó cambiar a 23:00 con el motivo «a solicitud del cliente». Las fechas sintéticas son de invierno de 2099 para que el ensayo sea reproducible sin depender del día de ejecución. No se copió ni modificó SRV-000022.

El origen exacto es el constraint trigger **`public.services.validate_services_integrity`**, `AFTER INSERT OR UPDATE`, **DEFERRABLE INITIALLY DEFERRED**, que ejecuta **`public.validate_service_integrity()`**. La rama de estados `confirmed`/`in_progress` exige una asignación con `assignment_status='accepted'` y lanza `23514: Services require an accepted assignment before confirmation.`

Orden de 0068:

1. `admin_edit_service_versioned` valida actor, clave, versión y estado; bloquea gate de 0063, servicio y asignación.
2. Para cambios relevantes llama a `reassign_service`, que delega en `assign_service`: termina la asignación anterior e inserta otra `pending_acceptance`. No actualiza `services.operational_status`.
3. Llama a `update_service`, que actualiza `public.services` (fecha/notas/autor) conservando `confirmed` y encola la validación diferida.
4. La función devuelve un resultado, pero el **COMMIT falla**: la asignación ya no está aceptada. PostgreSQL revierte fecha, renovación, revisión, auditoría y recibo. Un resultado PL/pgSQL anterior al COMMIT no constituye un guardado confirmado.

La reproducción comprueba el SQLSTATE, texto exacto, contexto `validate_service_integrity()` (línea 47), retorno de RPC anterior al fallo y coincidencia completa del contexto antes/después del rollback.

### Condición histórica y alcance

Las lecturas de producción fueron exclusivamente SELECT. Confirmaron el trigger y estos MD5 de `pg_proc.prosrc`, coincidentes con la fixture usada:

| Función | MD5 |
| --- | --- |
| `validate_service_integrity()` | `1a6e03b875951b8441cc8e07a1b576ac` |
| `update_service(uuid,timestamptz,text,text)` | `ab341ad78acfab2c34b51edf68471c27` |
| `admin_edit_service_versioned(uuid,uuid,text,timestamptz,text,text,text)` | `96a7212413b61f8d9e32c87d7400f791` |

El historial de SRV-000022 registra la asignación aceptada terminada y la nueva pendiente a las **14:58:03 UTC del 05/12/2026**, anteriores a la instalación de 0068. Una reasignación válida puede conservar `confirmed` porque cambia únicamente asignaciones: no dispara el constraint trigger de **services**. No es una transición introducida por la presentación de estados. El conflicto se manifiesta al actualizar después la fila del servicio. También afecta a una reprogramación de un servicio aceptado: 0068 termina esa aceptación antes de actualizar la fila confirmada.

En la lectura puntual, SRV-000022 fue el único servicio confirmado sin asignación aceptada activa. Esta cifra no representa todos los servicios susceptibles: servicios confirmados aceptados (como SRV-000023) también están expuestos si se cambian condiciones relevantes con 0068. Incluso editar solo notas internas de un confirmado ya pendiente puede disparar la restricción, aunque no renueve la asignación. No se efectuó una búsqueda ni una reparación financiera de negocio.

La cobertura nativa anterior de 0068 no detectó el fallo: los casos relevantes verificaban el resultado y terminaban con ROLLBACK sin forzar las restricciones diferidas. Las nuevas pruebas usan **COMMIT y lectura posterior** para transiciones válidas, y verifican rollback para errores reales. Las pruebas antiguas y el SQL instalado se conservan como referencia histórica; no se presenta su resultado como prueba de persistencia del circuito corregido.

## Solución aditiva local

Archivo generado con el CLI del proyecto: **`20261205182040_0069_service_edit_confirmation_integrity.sql`**. No instalado. Sustituye únicamente el cuerpo de `admin_edit_service_versioned`, conservando firma, OID, SECURITY DEFINER, search_path, propietario y ACL. Comprueba los MD5 de sus tres dependencias antes de aplicar el cambio. No modifica migraciones anteriores ni contiene backfill o actualizaciones de servicios fuera de la función.

Orden corregido:

1. Conserva autorización, REAL/QA, aislamiento, gate/bloqueos, versión y recibo idempotente. Valida el motivo antes de mutar.
2. Si el servicio está confirmado y el cambio requiere renovar aceptación, o carece ya de aceptación activa, efectúa **`confirmed → pending` antes de terminar/reemplazar la asignación**. No es una corrección arbitraria de una etiqueta: es la transición necesaria para cumplir el contrato de confirmación existente.
3. El escritor central de historial existente registra la transición. Un evento de auditoría `service_acceptance_reset_for_edit` añade actor, request_id, estado anterior/nuevo, relevancia y motivo aportado. El motivo técnico del reset queda también en la descripción auditada, incluso para una edición menor sin motivo de renovación.
4. Renueva solo cuando cambian fecha u observaciones externas con asignación; conserva el historial, conductor/vehículo y validaciones de `reassign_service`. Las notas internas no renuevan asignación. Si la asignación está aceptada y solo cambian notas internas, conserva `confirmed` y `accepted`.
5. Delega la edición en `update_service`. Una fecha idéntica se transmite como NULL a ese contrato, evitando activar indebidamente su prohibición histórica de reprogramación de aceptados.
6. La revisión de condiciones y los tickets de aceptación de 0068 siguen vigentes. Solo una nueva aceptación de la asignación y versión actual reconfirma a través del contrato existente.

No se eliminan ni alteran los triggers de integridad, transición, revisión, historial o aceptación. Una confirmación sin asignación aceptada continúa fallando. No se fuerza ninguna aceptación. Los servicios iniciados, completados y terminales siguen protegidos. El precio previsto y los datos financieros permanecen intactos.

El estado visible continúa siendo Por aceptar mientras se espera al conductor. Un servicio sin asignación permanece Por asignar. El detalle y el historial reflejarán la transición operativa explícita; la aceptación lo devuelve a Confirmado. La interfaz del conductor se actualiza con sus lecturas existentes; no se añade un canal Realtime.

## Mensajes y respuestas inciertas

`src/js/services.js` traduce errores de dominio conocidos sin mostrar SQLSTATE, detalles ni hints de PostgreSQL. El error reproducido explica que la asignación necesita actualizarse y que no se han aplicado modificaciones. Conflictos de versión/concurrencia requieren actualizar y revisar. La carga del formulario de edición también oculta textos internos.

Una respuesta de transporte incierta **no** se presenta como rollback. Un guardado confirmado cuyo refresco falla se presenta como guardado pendiente de consulta. En ambos casos se bloquea el reenvío, incluso mediante Enter o invocación repetida del submit, sin reintento automático de escritura. La clave y la semántica de recibos del backend se conservan.

## Validación y reproducibilidad

- `node tests/service-edit-0069.local.cjs --reproduce-only`: reproduce 0068 sin instalar 0069 en la base aislada.
- `node tests/service-edit-0069.local.cjs`: reproduce el defecto, aplica 0069 exclusivamente en esa base y ejecuta **18 escenarios nativos aprobados**, incluida instalación sin cambios de filas/ACL/RLS y **tres carreras entre conexiones independientes**. Comprobaciones efectivas de COMMIT; la base se elimina al finalizar. Cero conexiones de producción desde el runner.
- Casos: confirmado/pendiente, reprogramación de aceptado, aceptación renovada y desactualizada, notas internas con aceptación y con condición histórica, rechazo/sin asignación, reasignación posterior, replay idéntico y payload distinto, rollback de auditoría (incluidos registros privados), privilegios `authenticated`, denegación de conductor/QA, confirmación inválida y protección de iniciado/completado. Snapshots financieros conservados.
- Frontend específico: **46/46 aprobadas**, incluido el formulario real con respuesta diferida 23514 y protección de reenvío incierto. Trece pruebas nuevas de errores, más regresiones de Madrid, edición, asignación y aceptación.
- Chromium local: doce escenarios de mensaje de error (sin asignar, pendiente y aceptado, en 320/390/768/1440 px), sin SQL interno ni desbordamiento, con controles y navegación de teclado conservados. Regresión visual existente de Servicios en 320/390/640/768/1024/1440 px. La respuesta fallida del transporte visual es una fixture; la reproducción de PostgreSQL es nativa y separada.
- Ejecución global final: **1099/1099 aprobadas, cero fallos, cero omitidas**, en 462,4 segundos. `git diff --check` satisfactorio. Los diez archivos ajenos conservan exactamente sus SHA-256 de referencia y los SQL 0050/0063/0066/0067/0068 siguen intactos.
- SHA-256 definitivo del SQL 0069: **`c54771004acb56ae496e52898f38ff2b7e466d63ba29f4c3bc6cf7f3b34456ed`**. Una entrada acotada en `.gitattributes` conserva sus bytes entre checkouts, sin cambiar atributos de archivos anteriores.

Evidencias locales ignoradas: `temp/service-edit-0069-reproduction.log`, `temp/service-edit-0069-native-final.log`, `temp/service-edit-0069-frontend.log`, `temp/service-edit-0069-visual.log`, `temp/service-edit-0069-global.log`. Dependencias de las pruebas globales: `ELARA_PGLITE_ROOT` y `ELARA_SUPABASE_SDK_FILE` configuradas como en los ensayos previos. Ejecución: `node --test --test-concurrency=2 tests/*.test.cjs`.

## Procedimiento de instalación futura y riesgos

Esta intervención **no autoriza instalar, guardar cambios reales, hacer commit, push o desplegar**. No se ejecutó el formulario contra producción. SRV-000022 conserva su estado/datos previos.

1. Revisar el diff limitado y hashes; confirmar 0068 como base y los tres MD5 de dependencias, firma/propietario/ACL, triggers y RLS. Repetir el runner nativo con COMMIT, regresiones y `git diff --check`.
2. Bajo autorización posterior, obtener respaldo fresco cifrado y restaurarlo en entorno aislado. Tomar referencias de servicios/asignaciones y del libro financiero con el preflight vigente, compatible con movimientos y saldos reales. No exigir cajas vacías ni reparar datos para superar el control.
3. Aplicar **solo 0069**, con procedimiento transaccional y guardas de deriva. Antes de COMMIT verificar que solo cambia la definición autorizada, sin modificación de filas, ACL, RLS o contratos 0050/0063/0066/0067 y demás funciones de 0068. Si falla, ROLLBACK y detenerse.
4. Publicar el frontend autorizado de mensajes y comparar recursos por SHA-256. El frontend mejorado puede traducir el fallo del backend anterior, pero **no lo corrige sin 0069**.
5. Comparar integridad antes/después y hacer lecturas autenticadas. No usar servicios reales para ensayar guardados, aceptaciones, rechazos, reprogramaciones o cobros. El nuevo circuito se comprueba por escritura únicamente en entorno aislado; en producción la siguiente edición legítima del usuario será una operación de negocio explícita.
6. Si la instalación no llegó a COMMIT, revertir la transacción. Si ya fue confirmada, evaluar recuperación con la definición anterior respaldada y ensayo aislado; no borrar historial ni revertir datos de negocio automáticamente. Preferir corrección posterior si ya se realizaron operaciones válidas.

Riesgos/límites: el estado operativo persistido pasará a pending en las ediciones descritas, con auditoría y nueva confirmación tras aceptar; consumidores externos que interpreten confirmed sin consultar asignación deben revisar esa semántica. No se normalizan todos los servicios existentes. Una reasignación futura mediante el RPC histórico puede conservar confirmed/pendiente; la próxima edición versionada lo normaliza explícitamente. Las actualizaciones entre sesiones requieren Actualizar o volver a entrar. No hay validación de escritura de esta corrección en producción.

Archivos del encargo: este informe; `src/js/services.js`; SQL 0069 nuevo; `tests/service-edit-0069.local.cjs`; `tests/service-edit-0069-errors.test.cjs`; `tests/service-edit-0069.visual.cjs`; `.gitattributes` (solo la entrada del SQL nuevo). Los diez archivos ajenos se conservan y los cinco SQL protegidos no se modifican.

**Dictamen: APTO para revisión e instalación futura autorizada.** Corrección preparada y validada localmente. 0069 no instalada; sin commit, push ni despliegue. Producción no ha recibido escrituras de negocio durante la intervención.
