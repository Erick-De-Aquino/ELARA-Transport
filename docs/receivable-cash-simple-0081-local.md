# Cobros posteriores simplificados — 0081

APTO LOCAL. 10/12/2026. Sin conexiones ni escrituras de producción, commit, push o despliegue.

Migración aditiva propuesta: `20261210210000_0081_receivable_cash_simple.sql`; numeración libre en el repositorio. SHA-256: `2a91d7ae43049dc1af36b5df20a9856846adb7c53b510ab6e94d7ecf3907b642`.

## Cambio

CxC conserva su listado e historial originales. Se elimina únicamente el listado duplicado de cobros posteriores. Superadmin abre «Registrar cobro» desde el detalle del REC, previa confirmación de capacidad en backend. Desconocimiento, error, permiso insuficiente o saldo bloqueado mantienen deshabilitada la acción. Administrativo conserva su circuito anterior, sin ampliar sus facultades. Conductor conserva el listado autorizado de Mis finanzas y utiliza el mismo formulario simplificado.

El formulario pide importe (saldo precargado y editable), receptor/custodia autorizados, observación opcional (máximo 1000 caracteres) y confirmación obligatoria. No solicita fecha, hora, precisión ni evidencia. Se reutilizan estilos existentes, scroll, foco y Escape. El historial distingue «Contabilizado» para registros nuevos y conserva las etiquetas de fechas históricas anteriores.

Dos RPC nuevas: `get_receivable_cash_now_context(uuid)` y `collect_receivable_cash_now(uuid,text,uuid,jsonb)`. Reutilizan contexto, permisos, versión, cuentas de custodia y recibos 0080. No reemplazan funciones ni alteran tablas, políticas, permisos anteriores o datos. EXECUTE solo postgres/authenticated, con autorización interna Superadmin o Conductor válido; sin acceso directo a tablas privadas ni nuevas excepciones.

La RPC ordinaria acepta importe, cuenta, persona receptora, observación opcional e identificadores de pagos conocidos. Backend obtiene operador, servicio, cliente y ejecutante; valida receptor y custodia. Fecha del servidor usada como contabilización en pago/movimiento y recibo: `stored_timestamp_role=accounting_timestamp`, `precision=not_declared`, `effective_receipt_at=null`, `effective_receipt_time_known=false`. El campo técnico `received_at` de la tabla privada 0080 contiene ese timestamp acompañado de su significado explícito; no se presenta como fecha histórica observada. No se inventan segundos ni recepción efectiva. Fiscalidad y devengo definitivos permanecen intactos.

Un COMMIT crea un pago, sus allocations, una entrada de custodia, recibo y auditoría; parcial conserva saldo, completo pasa al historial de saldadas. Caja central excluida. Rendición posterior no crea otro pago ni altera comisiones. UUID estable por operador, argumentos inmutables, misma exclusión de solicitud 0080, bloqueos de permisos/custodia/servicio/finanzas/CxC, versión y reconocimiento exacto de pagos previos. Errores revierten todo. Ante respuesta incierta se consulta el recibo antes de reenviar la misma solicitud.

0073, 0079 y 0080 quedan intactos, incluidos recibos y evidencias históricas. Una solicitud 0080 pendiente en sessionStorage se reconcilia o reenvía con su RPC y payload originales; no se transforma en un nuevo cobro ordinario. La función nueva no acepta campos temporales enviados por el cliente.

Los permisos por CxC no cambian: conductor ordinario solo ejecución propia o encargo vigente; Superadmin puede registrar por receptor ejecutante/autorizado. Registrar por Roner el servicio que ejecutó no requiere fabricar un expediente ni conceder encargo. No se concede ninguno durante instalación.

## Validación

- 33/33 pruebas de interfaz/regresión relacionadas: integración real del detalle REC, acción única, capacidad desconocida/error/backend anterior, sesión, reapertura, listado y navegación CxC, saldos e historial. La expectativa anterior de montaje duplicado se sustituye por acción en detalle; no se elimina cobertura de Conductor.
- 18 escenarios nativos PostgreSQL 17.12 en base desechable loopback: instalación aditiva con todas las definiciones/datos previos intactos; propio/ajeno, encargo/revocación/caducidad, Superadmin por receptor, ACL/RLS, REAL/QA, total/parcial/sobrepago, versión, claves iguales/distintas en conexiones concurrentes, rollback de auditoría, custodia, rendición sin otro ingreso, liquidaciones intactas, precio provisional bloqueado, precio/base/IVA conservados, recibos privados/inmutables, observación opcional/límite, tiempo contable y compatibilidad/replay 0080 tras COMMIT.
- Chromium real 390/1440 px, fixture local: apertura desde acción de detalle, receptor explícito y propio bloqueado, observación vacía, sin campos temporales, confirmar/desmarcar, sobrepago, respuesta perdida/reapertura/recibo sin duplicar, solicitud antigua 0080 con argumentos idénticos, saldada de solo lectura, sesión, historial, Escape/foco y sin desbordamiento. Evidencia: `C:/Users/erick/AppData/Local/Temp/elara-receivable-0081-lEBbGe`. El entrypoint visual 0080 remite a esta cobertura actual y su caso de compatibilidad.
- Paquete local: 62 recursos, sin nuevas dependencias ni cambio del manifiesto de inclusiones. Inventario final y conservación de archivos ajenos: `temp/0081-final-inventory.json`. `git diff --check` correcto; índice vacío.

Límite material: sin fecha/evidencia no se puede demostrar automáticamente que dos declaraciones con nuevas claves, datos refrescados y saldo restante sean el mismo hecho físico. Se exige confirmación; reintentos, concurrencia y pagos conocidos sí se controlan en backend. No se implementan anulaciones ni compensaciones.

## Publicación posterior — requiere autorización

1. Preflight vigente, respaldo fresco cifrado/restaurado, hash aprobado y contratos/datos intactos.
2. Instalar exclusivamente 0081 en transacción y verificar adiciones, ACL, RLS y huellas sin cobros reales. Frontend publicado 0080 sigue funcionando.
3. Publicar solo el paquete autorizado y verificar los 62 recursos. Frontend nuevo con backend sin 0081 mantiene bloqueada la acción; no hace escrituras alternativas.
4. Verificación autenticada solo lectura de detalle, modal y permisos; prueba financiera real únicamente con autorización independiente.

Antes de COMMIT: ROLLBACK ante fallo. Después, preservar pagos/recibos; no borrar historia con un down. Es posible volver al frontend anterior porque sus RPC permanecen intactas.
