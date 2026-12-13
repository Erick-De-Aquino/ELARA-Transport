# 0083 — Custodia y trazabilidad financiera

**APTO LOCAL.** Validación final: 69/69 pruebas de interfaz, 16/16 escenarios PostgreSQL 17.12 y Chromium 390/1440 px. Producción sin intervenir.

Implementación exclusivamente local sobre el paquete visual de `finance-interface-traceability-local.md`. Sin conexiones de producción, migraciones remotas, permisos reales, commit, push ni despliegue. La validación final y los hashes se registran en `temp/0083-final-inventory.json`.

Migración: `20261212221500_0083_financial_custody_traceability.sql`. Numeración 0083 libre en el repositorio al crearla; deberá revalidarse remotamente antes de instalar. SHA-256: `6300b7dda5a45894ed313cf2da73b77c5dcdb9d93c6206d188961ed5f967beb2`.

## Alcance backend

- Nuevo helper privado `can_receive_receivable_cash(uuid,uuid)`: separa la autorización de cobrar una CxC (`can_collect_receivable`, sin cambios) de la selección de receptor. Superadmin puede seleccionar al ejecutante acreditado por cierre/asignación o una identidad funcional activa con rol Superadmin/Administrativo vigente, siempre con custodia válida, moneda y origen coincidentes. También admite la custodia de tipo driver de una persona con rol administrativo habilitado; no identifica privilegios por nombre, correo o ID fijo. Un encargo de cobro por sí solo no hace elegible a un conductor ajeno como receptor seleccionado por Superadmin.
- El conductor conserva exclusivamente su custodia propia; los encargos legítimos siguen permitiéndole cobrar las CxC autorizadas. Ningún encargo, rol o permiso se concede, elimina o modifica por instalar la migración.
- Se adapta únicamente la selección de cuentas de `get_receivable_cash_context(uuid)` mediante CREATE OR REPLACE en el nuevo SQL; no se edita el archivo histórico. Se conserva firma, campos, versión, propietario y ACL; se añade `custody_contract: 0083`. Una huella del cuerpo 0080 bloquea la instalación si existe una modificación incompatible. Los writers de 0080/0081, sus firmas y recibos permanecen intactos.
- Nuevo trigger `receivable_cash_receiver_guard`: solo valida INSERT con claves de movimiento 0080/0081. Verifica operador, CxC/receptor y bloquea identidades/roles con FOR SHARE NOWAIT para no esperar en orden inverso ante una operación administrativa concurrente. Un conflicto revierte conjuntamente pago, allocations, saldo, auditoría y movimiento; el frontend conserva la misma solicitud incierta y consulta el recibo antes de reintentar. No afecta al cierre 0082 ni al circuito retrospectivo 0073/0079.
- Los recibos confirmados antiguos se recuperan y reproducen antes de llegar al INSERT; no se reevalúan ni se reescriben sus receptores históricos. No hay backfill ni DML de datos en la instalación.

## Lecturas nuevas

- `get_cash_custody_holders(uuid[])`: hasta 100 cuentas por llamada, Administración o custodia propia. Devuelve titular funcional y código por FK, separados del operador. Incluye cuentas suspendidas/cerradas para consulta; eso no las habilita para nuevos cobros. No devuelve UUID Auth, credenciales, correos ni notas de usuarios.
- `list_custody_cash_history(uuid,uuid,integer,uuid)`: conductor opcional, cursor de movimiento, límite 1–100 y CxC opcional. Administración consulta su ámbito; Conductor solo su custodia. Paginación descendente estable por fecha automática de registro e ID, una entrada por movimiento de pago, sin rendiciones como un nuevo ingreso. Incluye pagos registrados por otro operador y acreditaciones 0079; no depende de que el receptor pueda cobrar actualmente esa CxC.
- Expone servicio, referencias REC, pago, movimiento, importe/moneda, estado, registro administrativo, receptor y operador. Las identidades históricas se obtienen de recibos 0080/0081 o evidencia 0079 cuando existen; para custodias de driver se respalda además en el vínculo de cuenta inmutable tras movimientos. No se supone que el titular administrativo actual fuese receptor histórico si no existe referencia acreditada: en ese caso se indica información no disponible.
- Las RPC requieren sesión funcional válida, verifican permisos y REAL/QA en servidor y solo tienen EXECUTE para authenticated/postgres. Helpers privados sin EXECUTE de roles API. No se amplía SELECT sobre tablas ni se cambian políticas RLS.

## Integración frontend

Caja consume la proyección para titulares administrativos. CxC consume la trazabilidad autorizada por REC para distinguir receptor/operador, sin sustituir el receptor por quien registró. Mis finanzas añade «Cobros registrados en tu custodia», separado de cobros pendientes y rendiciones, con tarjetas de solo lectura y movimiento relacionado. Error de lectura no equivale a historial vacío; se protege el cambio de sesión, respuestas tardías y reapertura sin duplicar secciones.

El formulario mínimo y su idempotencia se conservan. El frontend nuevo mantiene Registrar cobro bloqueado si no confirma `custody_contract=0083`; no deduce disponibilidad de un error de red. Las demás mejoras visuales del paquete anterior se mantienen.

## Validación

- 69/69 pruebas afectadas de interfaz: permisos/capacidad, proyección administrativa, receptor distinto del operador, chips, CxC, Caja, Dashboard, historial, ausencia de datos, error, sesión, reapertura y reintentos. Dos fixtures 0081 se actualizan para declarar la capacidad 0083; una prueba negativa específica verifica el bloqueo sin esa capacidad.
- 16/16 escenarios PostgreSQL 17.12 nativo desechable en 127.0.0.1:15436: conservación completa de datos al instalar; writers/ACL preservados; recibo previo con receptor ahora no elegible; encargos; selección administrativa; historial 0081/0079; permisos propios/ajenos; REAL/QA; doble envío con conexiones independientes y COMMIT; contención de roles con rollback; custodia cerrada; parcial; central, rendiciones y comisiones; regresión del cierre automático 0082. La ejecución final acredita además que los cinco cuerpos instalados coinciden exactamente con el SQL actual. Evidencia: `temp/0083-native-final.log`.
- Chromium local 390/1440: formulario, confirmación, custodia propia, respuesta incierta/recibo, navegación, separación del historial, reapertura, receptor/operador y ausencia de desbordamientos. Log `temp/0083-visual.log`; capturas `C:/Users/erick/AppData/Local/Temp/elara-receivable-0081-pPfuGh/`. Las pruebas de UI usan fixtures explícitos, no se presentan como verificaciones de producción.
- Paquete local de 62 recursos compilado y verificado, huella `ba116b4deb3bf0a604bd15de8090f8b853fa7c15c7f8cc701fc0347b555bfdca`. Sin recursos nuevos ni cambios del manifiesto. Integridad ajena y diff --check se comprueban al cerrar el inventario.

## Despliegue posterior, con autorización independiente

1. Revalidar proyecto, producción en 0082, numeración libre, hashes del paquete y dependencias; obtener respaldo fresco cifrado/restaurado y huellas históricas/financieras.
2. Instalar exclusivamente 0083 transaccionalmente. Verificar contexto acotado, funciones, trigger, propietarios/ACL, REAL/QA y datos antes/después, solo mediante lecturas. El frontend anterior conserva sus firmas; una selección antigua que ya no sea admisible debe ser rechazada, no contabilizada.
3. Publicar después el frontend combinado con el paquete visual, índice/checkout y 62 hashes públicos. Verificar con sesiones legítimas de Administración y Conductor sin registrar operaciones. Cualquier cobro o prueba real requiere autorización separada.

Antes de COMMIT, rollback ante discrepancias. Después de la instalación no retirar el guard ni restaurar una selección más amplia automáticamente; cualquier reversión debe preservar recibos y actividad concurrente. La publicación del frontend anterior por sí sola no requiere revertir el backend.
