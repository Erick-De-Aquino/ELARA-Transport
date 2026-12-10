# Cobros pendientes — Fase 2B / 0079

APTO LOCAL. 9 de diciembre de 2026. Sin instalación remota, datos de producción, commit, push ni despliegue.

## Contrato y alcance

Migración creada con la CLI tras verificar 0079 libre: `20261209214512_0079_collection_review_cash_credit.sql`.
SHA-256: `bb60baca94b17952dc55ceed39aae585909ce07b211218b0c908f67dd0ea568f`.

RPC nuevas: `get_collection_review_cash_context(uuid)` y `credit_collection_review_cash(uuid,text,uuid,jsonb)`, exclusivas de Superadmin mediante sesión/contexto vigentes. La segunda recibe expediente, versión, UUID estable y detalles acreditados. No recibe ni suplanta el JWT del receptor. No modifica Auth, roles o permisos de conductores.

0050 no admite un conductor arbitrario como receptor en su ruta administrativa y su ruta Conductor exige el ejecutante autenticado. Se conserva íntegro: la nueva RPC reproduce su orden de bloqueos (solicitud → custodia → servicio → finanzas → CxC → expediente) y utiliza los mismos triggers de pago, allocations, recalculo de CxC y validación del libro. No llama a esa ruta fingiendo identidad ni añade cuentas de conductores al cobro central.

Se amplía únicamente el CHECK de decisiones de `collection_review_resolutions` para `credit_cash`. Las funciones, filas y recibos existentes 0078 se conservan. Se añade `elara_private.collection_review_cash_evidence`, inmutable, RLS activa y sin privilegios API directos. El historial, estados y recibo 0078 reconocen la resolución nueva sin modificar sus funciones. No hay DML de migración, backfill, pagos o custodias históricas reescritos.

- Dinero nuevo: importe positivo en céntimos, hasta el pendiente; precio definitivo y servicio completado obligatorios. Se abre o reutiliza una única CxC activa antes del pago. El trigger existente crea la allocation del servicio; se vincula la allocation de CxC y se crea una sola entrada en custodia. El resto queda pendiente; al saldarse permanece la CxC pagada en historial.
- Pago previo: selección explícita del pago y su misma cuenta de custodia; no se aceptan nuevos importe/fecha/precisión. Se vincula sin otro pago, movimiento o cambio económico. La precisión se identifica como `existing_record`, conservando el pago y su trazabilidad originales.
- Receptor: persona titular de una custodia activa de conductor o administrativa, identificada por backend, moneda y ámbito compatibles; caja central excluida. Se comprueba la persona esperada para evitar aceptar una identidad cambiada. No se crean cuentas automáticamente ni se deduce el receptor de la asignación.
- Ejecutante, receptor y Superadmin registrador se guardan por separado. Evidencia y motivo obligatorios; los pagos ya contabilizados deben coincidir exactamente con los revisados y requieren explicación de conciliación. Una recepción equivalente, pago pendiente, allocation/movimiento ambiguos o descuadre bloquean.
- Tiempo nuevo: instante exacto acreditado o límite inferior de minuto declarado, zona IANA y evidencia. Todo el minuto debe haber transcurrido y no puede preceder a prestación acreditada, inicio, finalización ni devengo. No se infieren anticipos ni segundos observados. Fecha administrativa separada. No hay formularios fiscales nuevos: precio provisional o cronología incompatible se bloquean.
- Clave y argumentos persistidos; reintento idéntico recupera el mismo recibo. Claves distintas, misma resolución, versión obsoleta y concurrencia se protegen mediante bloqueos y unicidad. Fallos de auditoría revierten pago, allocations, CxC, custodia y resolución. No se retira la alerta de forma optimista.

## Interfaz

Un único modal Dashboard/CxC. Mantiene precio, declaración y pagos separados. Acreditación disponible solo tras lectura correcta de la capacidad Superadmin; si 0079 falta o falla, conserva las acciones básicas 0078 sin ofrecer la nueva operación. Precarga servicio, cliente, ejecutante, precio, pagos y saldo; solicita receptor real, importe acreditado, fecha/hora/precisión y evidencia/motivo desconocidos. Un pago existente precarga y bloquea sus hechos. Reutiliza el conversor Europe/Madrid existente y rechaza horas ambiguas/inexistentes. No crea dinero desde llamadas frontend independientes.

## Validación final

- 15 escenarios PostgreSQL 17.12 nativos, loopback desechable: instalación sin DML y funciones anteriores idénticas; completo/parcial; receptor distinto; rendición sin otro ingreso; precio provisional/desconocido; pagos previos y conciliación; duplicados; custodia incorrecta/central; rollback de auditoría; Superadmin/Administrativo/Conductor/anon; REAL/QA; claves concurrentes iguales/distintas; COMMIT/replay; cronología exacta/minuto; evidencia inmutable y precio/base/IVA conservados. La prueba de minuto espera tiempo real, sin alterar relojes ni fechas históricas de la fixture.
- 60/60 pruebas afectadas y regresiones (0078, revisiones, Dashboard, CxC y empaquetado), sin suite global.
- Chromium real 390/1440 px: receptor explícito, conversión Madrid y minuto, confirmar/marcar/desmarcar, cierre/reapertura, respuesta perdida y recuperación sin segundo envío, vínculo de pago existente sin nuevos hechos, fallo de capacidad cerrado, historial de solo lectura, Escape/foco y sin desbordamientos. Repetida también la regresión visual 0078 en ambos anchos.
- Inventario final y hashes: `temp/0079-final-inventory.json`. `git diff --check` correcto, índice ordinario vacío. Archivos ajenos y migraciones históricas verificados contra `temp/0079-start-baseline.json`.

## Despliegue posterior y límites

Requiere autorización independiente. Preflight de proyecto, última migración 0078, hash exacto, integridad financiera, permisos y respaldo fresco cifrado/restaurado. Instalar exclusivamente 0079 en transacción; verificar esquema y contratos sin pagos de prueba reales. Después publicar el frontend aislado, conservando 61 recursos, y verificar hashes/lecturas autenticadas. La transición backend primero es compatible con 0078; no reinstalar migraciones anteriores.

Ante incidencias, detener nuevas acreditaciones y preservar evidencias; nunca borrar resoluciones/pagos ni ejecutar un down que retire hechos financieros. El frontend anterior puede leer el estado terminal, aunque no presentar todo el detalle nuevo. No se han probado pagos reales ni teléfonos físicos. Quedan fuera anticipos, corrección de custodia histórica, anulación/reversión, receptores sin custodia válida, cobros posteriores Fase 3 y cambios en comisiones/liquidaciones. El mecanismo no puede demostrar por sí mismo la veracidad material de una declaración: requiere evidencia y confirmación de Superadmin.
