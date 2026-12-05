# Preflight financiero de 0067

El verificador `scripts/qa/financial-integrity-0067.cjs` sustituye la antigua precondición de cajas vacías. Su colección de datos se ejecuta en una transacción de solo lectura y snapshot consistente. No llama a operaciones de cobro, rendición, ajuste, recálculo con escritura ni liquidación.

## Semántica y alcance

El saldo contable de cada caja es su apertura más entradas menos salidas del libro completo. `cash_accounts` no almacena un campo de saldo actual. La comparación independiente usa céntimos enteros y contrasta el resultado con `calculate_cash_account_balance` sobre cajas REAL, como exige su alcance operativo. No se llama a esa función con identificadores QA desde el contexto REAL.

Una rendición presentada o recibida todavía no genera traslados. La verificada debe tener exactamente una salida de su caja de origen y una entrada de la central por el importe verificado, con moneda, titular, fuente y referencia coincidentes. En el modelo 2 se comprueban reservas, aplicaciones y el espejo de consumo de fuentes de 0045. El declarado puede diferir del verificado conforme al contrato: los ítems conservan el declarado y el traslado/aplicación usa el verificado.

Los arqueos comparan efectivo físico con una expectativa histórica. Sus diferencias y las discrepancias administrativas no cambian automáticamente el libro. No se compara una cuenta física antigua con el saldo actual como si fueran magnitudes equivalentes. Las reservas pendientes y los descuentos de liquidación son compromisos; un traslado verificado ya descontado del libro no vuelve a restarse como compromiso.

Se revisan todos los movimientos REAL y sus referencias, no una lista cerrada de servicios. El grafo de referencias incluye registros QA para detectar cruces con REAL en ambas direcciones. La conciliación económica se aplica al libro REAL; no se presenta como una certificación económica de fixtures QA históricos. Los movimientos REAL actuales corresponden a cobros de servicio y traslados de rendición, con reglas específicas. Para otras categorías se valida importe, signo, cuenta, moneda, titular, referencias y saldo; no se inventa una correspondencia de negocio fuera de su contrato.

## Condiciones que bloquean

- Cajas requeridas ausentes, inactivas o con titulares/tipos/monedas incompatibles; duplicación de cajas activas por titular.
- Referencias inexistentes, registros financieros sin clasificación o cruces REAL/QA.
- Identificadores, claves idempotentes o efectos de cobro/reversión duplicados.
- Cobro completado sin su único movimiento o sin asignaciones monetarias coincidentes; pagado/pendiente del servicio incoherentes con las asignaciones completadas.
- Movimiento con importe, dirección, moneda o titular incompatibles; reversión que no compensa su original.
- Traslado prematuro, duplicado, faltante o distinto del verificado; caja, titular o referencia de rendición incorrectos.
- Ítems, reservas, aplicaciones, capacidad o espejo de consumo de fuentes incompatibles; fondos comprometidos sin cobertura contable conforme a 0045.
- Fórmula de diferencia incorrecta en arqueos/discrepancias.
- Restricciones sin validar, índices inválidos/no preparados o triggers deshabilitados.
- Cambios imprevistos de funciones, propietarios, ACL, RLS, triggers, vistas o índices previos respecto de las referencias aprobadas. El controlador de instalación comprueba estos contratos aparte de la conciliación de datos.
- Ausencia de respaldo fresco cifrado, restaurado y contrastado, cambio del SQL autorizado o de la base entre respaldo y transacción de instalación.

No se convierten esos fallos en avisos. El resultado contiene código, tabla, identificador y referencia de la diferencia. Los snapshots completos y las referencias operativas se conservan cifrados fuera del paquete público.

La sincronización de sesión de 0053 actualiza `last_seen_at` y el trigger de actualización registra `updated_at`; el frontend la ejecuta cada 30 segundos. Se contrasta el contenido completo de `app_sessions` con la tabla extraída del respaldo. Solo esos dos campos pueden avanzar de forma monotónica sin bloquear; IDs, número de filas, identidades, contexto, caducidad y restantes campos deben coincidir exactamente. Se prueban cambios de contexto/caducidad, inserciones/borrados y regresión temporal como fallos. Esta excepción específica no se aplica a ninguna tabla financiera ni admite cambios de roles o Auth.

## Información que no bloquea por sí sola

- Saldo distinto de cero, existencia de movimientos y efectivo todavía no rendido.
- Rendición presentada o recibida pendiente de verificación, con sus reservas correctas.
- Diferencia física documentada con fórmula coherente; requiere su gestión administrativa habitual y no demuestra por sí sola corrupción del libro.
- Diferencia entre declarado y verificado permitida por el circuito de rendiciones.

## Pruebas y recuperación

`tests/financial-integrity-0067.test.cjs` contiene quince pruebas de estados válidos, datos deliberadamente alterados y límites del heartbeat de sesión. El caso adicional de `tests/driver-pricing-0067-harness.cjs`, ejecutado por el runner PostgreSQL nativo, crea el cobro y pasa por presentada/recibida/verificada mediante los contratos existentes. Comprueba también que retirar un movimiento de la copia de prueba produce un bloqueo. Las alteraciones de prueba nunca se ejecutan en producción.

El ensayo del respaldo restaura una base desechable sin red ni puertos. Debe reproducir el propietario de la base original: `pg_dump` no atribuye automáticamente ese propietario a una base creada manualmente. El primer ensayo local detectó esta diferencia de entorno; se corrigió únicamente el propietario de la base desechable, tras verificar el dato remoto por lectura, y se repitió. No se concedieron permisos de producción ni se cambió el SQL.

El ensayo transaccional del controlador aplica el SQL exacto, comprueba los contratos nuevos y anteriores y revierte. En producción, el controlador repite el preflight, contrasta el respaldo, bloquea brevemente las tablas, instala exclusivamente 0067 y verifica filas, finanzas, ACL e historial antes del único COMMIT. Un fallo previo revierte; una respuesta incierta de COMMIT requiere conciliación y no admite reintento automático.
