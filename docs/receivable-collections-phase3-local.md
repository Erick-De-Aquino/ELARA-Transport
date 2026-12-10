# Cobros posteriores en efectivo — Fase 3 / 0080

APTO LOCAL. 10/12/2026. Sin conexiones ni cambios de producción, permisos reales, commit, push o publicación.

## Alcance y contratos

Numeración 0080 libre verificada en las migraciones locales. Nueva migración aditiva: `20261210170000_0080_receivable_cash_collections.sql`. No sustituye funciones, triggers, políticas o tablas anteriores ni incluye DML histórico o concesiones a personas reales.

SHA-256 SQL: `166bac478aa865af5c0351af7a835287b1e7ca69f40a3f7c0ff7b680dd410e91`.

Se reutilizan los triggers y tablas de pagos, allocations, recalculo de saldo, custodia y fuentes para rendiciones de 0050/0058; cronología y precisión de 0073/0079. No se llama al cierre inicial fingiendo otra identidad. 0079 sigue reservada a expedientes de revisión y sus resoluciones; el cobro posterior no requiere fabricar un expediente ni modificarlo. Las declaraciones administrativas pendientes conservan su circuito de revisión aunque se cobre una CxC vinculada.

Dos tablas privadas con RLS, sin DML ni SELECT API directo: `receivable_collector_grants` y `receivable_cash_receipts`. Los recibos son inmutables. Permisos por identidad funcional existente + CxC + ámbito, con caducidad máxima de 90 días, revocación y auditoría con estado anterior/posterior. No se crean roles ni vínculos. La migración no concede excepciones, tampoco a Erick/Roner.

RPC públicas autenticadas, con autorización interna y `search_path=pg_catalog`:

- `set_receivable_collector_permission(uuid,uuid,timestamptz,boolean,text)`: solo Superadmin; encargo/revocación auditados. No se añade interfaz de gestión de permisos en esta fase.
- `list_receivable_cash_collections(uuid,integer,boolean)`: pendientes o saldadas autorizadas; páginas de hasta 100, orden estable por UUID y cursor exclusivo. Predeterminado 30.
- `get_receivable_cash_context(uuid)`: precio, saldo, pagos, versión opaca y custodias elegibles.
- `collect_receivable_cash_later(uuid,text,uuid,jsonb)`: cobro atómico de efectivo.
- `get_receivable_cash_receipt(uuid)`: solo recibo del operador autenticado, sin nueva escritura; sigue permitiendo conciliar una respuesta perdida tras revocar el encargo.

Conductor ordinario: ejecución histórica acreditada por cierre y asignación aceptada/finalizada, o encargo explícito vigente para esa CxC. Custodia propia derivada en backend. Superadmin: receptor real seleccionado; un conductor receptor ajeno también necesita encargo vigente, evitando una excepción implícita mediante registro por terceros. Las custodias administrativas requieren titular funcional activo y rol administrativo vigente. Caja central excluida de este flujo; el cobro administrativo central anterior 0050 permanece intacto. Administrativo no obtiene nuevas acciones.

## Garantías financieras y recuperación

READ COMMITTED; solicitud → permisos de la CxC en orden estable → custodia → servicio → finanzas → CxC en orden estable. La revocación espera a la operación que ya tiene el permiso bloqueado; una operación posterior revalida la denegación. Caducidad comprobada en backend. No se permite sobrepago, importe cero, moneda/custodia incompatible, precio provisional, servicio no completado, deuda discordante ni pagos pendientes/ambiguos.

Una transacción crea pago, allocation del servicio mediante el trigger existente, allocation de CxC, una entrada de custodia, recibo y auditoría. Fallar cualquiera revierte todo. Se conserva una única CxC: parcial mantiene saldo, completo pasa a `paid` e historial. Ejecutante, receptor y operador quedan separados. `actor_driver_id` del movimiento corresponde al receptor custodio, garantizando que la fuente se pueda rendir. No se modifican precio, IVA, liquidaciones ni comisiones.

Se revisan exactamente los identificadores de pagos ya contabilizados. Una recepción equivalente se bloquea incluso con otra cuenta receptora; se comparan instantes e intervalos de minuto de 0073/0079/0080. No se pretende demostrar automáticamente la veracidad material de la evidencia ni deduplicar hechos falsamente declarados con datos distintos. Ante ambigüedad se exige conciliación, sin editar/anular pagos ni trasladar custodias históricas.

Fecha efectiva, zona IANA, precisión exacta/minuto y registro administrativo separados. El límite inferior del minuto no se presenta como segundos observados; todo el minuto debe haber transcurrido. Se mantienen los controles de prestación y devengo, sin nuevos formularios fiscales ni anticipos.

UUID por operador y argumentos inmutables; COMMIT/replay devuelve el mismo recibo. Claves distintas compiten contra versión y saldo. El frontend conserva la solicitud antes del envío; tras respuesta incierta consulta recibo y solo admite la misma solicitud si no consta aplicada. No reenvía al cargar. Cambio de identidad o ruta retira los controles; no permite mezclar sesiones. Una confirmación exige casilla marcada y validaciones tanto cliente como backend.

## Interfaz

Nuevo módulo `receivable-collections.js`, montado en CxC para Superadmin y en Mis finanzas del Conductor. Pendientes e historial de saldadas separados; contexto precargado y receptor propio bloqueado cuando procede. Un único campo de evidencia/motivo, importe editable, fecha/hora/precisión y confirmación. Solo efectivo. En ausencia/error de 0080 no se habilita el cobro nuevo y se conservan los circuitos anteriores. Tras COMMIT se refrescan CxC/Mis finanzas y las lecturas financieras relacionadas.

Se reutilizan estilos de modal wizard; se evita la regla móvil de summary que ocultaba el encabezado en formularios largos. No se crean estilos globales ni se altera el formulario financiero existente. Manifiesto local ampliado de 61 a 62 recursos.

## Validación final

- 15 escenarios PostgreSQL 17.12 nativos, base aleatoria desechable en loopback: instalación aditiva sin cambios históricos; propio/ajeno; encargo, revocación concurrente y caducidad; Superadmin por receptor autorizado; Administrativo/anon denegados y permisos efectivos; total/parcial; una CxC; custodia del receptor; sobrepago; precio provisional sin deuda ficticia; saldo/pagos pendientes; duplicados entre custodias e intervalo minuto; UUID/replay tras COMMIT; dos conexiones con claves iguales/distintas; rollback de auditoría; REAL/QA; recibo privado e inmutable; precio/base/IVA conservados; rendición sin otro pago ni cambios en liquidaciones.
- 9/9 pruebas nuevas de interfaz y 43/43 regresiones relacionadas: 52/52 total, sin suite global. Regresiones 0077/0078, separación de declaraciones/deudas, Dashboard, navegación y empaquetado.
- Chromium real 390/1440 px, fixture local: confirmación obligatoria, marcar/desmarcar, sobrepago bloqueado, receptor explícito y propio bloqueado, minuto Madrid, respuesta perdida/reapertura/recibo sin segundo envío, cuenta saldada de solo lectura, sesión, historial, Escape/foco, encabezado accesible, scroll y ausencia de desbordamiento. Evidencia: `temp/0080-final-inventory.json`.
- `git diff --check` correcto; índice vacío. Archivos y hashes finales, incluidos 534 ajenos intactos y migraciones históricas, en el inventario local. Sin credenciales privilegiadas nuevas ni cambios Auth/Edge.

## Publicación posterior — requiere autorización independiente

1. Preflight de proyecto, última migración 0079, hash aprobado, permisos/contratos e integridad histórica/financiera. Respaldo fresco cifrado con restauración aislada comprobada.
2. Etapa A: instalar únicamente 0080 en transacción; verificar esquema, ACL, RLS, cero permisos concedidos y datos previos intactos, mediante lecturas. Reutilizar pruebas aisladas; no cobrar en producción para comprobar.
3. Etapa B: aislar este paquete, verificar bytes de índice y checkout, publicar frontend y comprobar 62 recursos y sesiones legítimas de solo lectura.
4. Cualquier encargo real para Erick/Roner requiere autorización separada, identidad/vínculo verificados, CxC concreta, motivo y caducidad; no habilitación global automática.

Ante fallo previo al COMMIT, ROLLBACK. Tras uso real, detener nuevas operaciones y conservar backend, recibos y evidencia; no ejecutar un down que borre hechos financieros. El frontend anterior puede seguir consultando los saldos actualizados. Fuera de alcance: Bizum, tarjeta, transferencia, compensaciones/anulaciones, cuentas nuevas automáticas, permisos reales y prueba en teléfonos físicos.
