# Confirmación de efectivo del conductor — validación local

Fecha: 2026-12-05. Alcance exclusivamente local. No se consultó ni escribió la base de producción; no se registró el cobro de SRV-000018 ni se modificó SRV-000019. Sin commit, push ni deploy.

## Solución y contratos

No requiere migración. Se reutilizan `get_service_financial_close_context`, `close_driver_service_financial` y `get_financial_close_receipt` de 0050. Si aún procede terminar operativamente, continúa el contrato independiente `advance_driver_service_progress`. No cambia ninguna firma, función SQL, permiso, rol, RLS o contrato 0066.

Administración conserva el control del precio definitivo, base e IVA. El conductor introduce exclusivamente el efectivo recibido, inicialmente igual al pendiente consultado. El formulario muestra número y cliente desde el servicio operativo, precio definitivo de solo lectura y pendiente resultante. Una casilla confirma la recepción real; editar el importe desmarca la confirmación.

- Igual al pendiente: `full` con el importe confirmado.
- Entre cero y pendiente: `partial`; exige motivo no vacío (`p_reason_code`), como requiere 0050. No se inventa un catálogo de motivos.
- Cero: `unpaid`, con motivo. No requiere cuenta de efectivo. Un precio definitivo cero conserva el caso contractual separado `no_charge`.
- Superior al pendiente: bloqueado, con revisión administrativa. Nunca se eleva el precio.
- Sin precio definitivo: no se habilita el cobro; se conserva la posibilidad contractual de completar la operación y dejar el cierre pendiente de Administración.
- Cierre resuelto o servicio ya pagado: resumen de solo lectura. Los cobros posteriores corresponden a Administración.

Antes de enviar se relee el contexto y se exige que el pendiente coincida con el que confirmó el conductor. Los cálculos de presentación usan céntimos. La validación definitiva y la contabilidad permanecen en PostgreSQL.

Se conserva el sobre de reintento 0050 por actor, contexto y servicio: referencia y payload inmutables antes de la primera escritura. Respuesta incierta bloquea la edición; comprobar/reintentar conserva la misma referencia e importe. Un recibo aplicado no vuelve a cobrar. Los rechazos conocidos sólo permiten corregir tras comprobar que no existe recibo. El bloqueo en la interfaz evita doble envío; los bloqueos e idempotencia SQL cubren sesiones concurrentes. Tras éxito sólo se actualizan lecturas, con aviso explícito si falla su actualización.

## Historial y consultas financieras

La causa de «Sin importe» era un filtro frontend que excluía de la consulta de precio los servicios completados. 0050 sí autoriza la lectura al conductor que acreditó su finalización. Se incluyen ahora esos servicios, manteniendo el control de acceso en el contrato y el filtro operativo QA/REAL existente.

El historial muestra precio, recibido acumulado, pendiente, estado y hora de consulta. Retiene únicamente agregados autorizados, sin recibos, identidades de pago o datos internos. Relee al entrar y después del cierre. Una respuesta fallida, ajena, incompleta o incoherente no se presenta como saldo válido ni recupera cifras de demo/cache.

El cierre recarga servicios/historial y `get_driver_cash_finance_summary` con las rendiciones, y vuelve a pintar Mis finanzas. Caja sigue consultando `get_admin_cash_movements` y `v_admin_cash_account_overview` al abrirse: el frontend no inserta ni duplica movimientos. El ingreso pertenece a la caja individual elegida por el backend. La caja central sólo recibe efectivo mediante el circuito posterior de rendición, recepción y verificación. Liquidaciones conserva sus consultas, elegibilidad y generación administrativa explícita; confirmar efectivo no genera una liquidación.

## Archivos

- `src/js/financial-close.js`: formulario del conductor, guardia de saldo, confirmación, recuperación, resumen y accesibilidad. Conserva los flujos administrativos/CxC.
- `src/js/driver.js`: lectura de completados, agregados del historial e invalidación/refresco financiero.
- `src/css/modals.css`: presentación, tarjetas, confirmación y adaptación estrecha.
- `tests/financial-close.test.cjs`: DOM real con adaptaciones de formulario de LinkeDOM y escenarios de efectivo; mantiene las regresiones administrativas.
- `tests/driver-price.test.cjs`: historial completado, privacidad y errores de lectura.
- `tests/driver-cash-close.local.cjs`: adapta únicamente la conexión del ensayo nativo 0050 al host aislado y añade 20/15/0 EUR, consulta de Mis finanzas y ausencia de liquidación automática.
- `tests/driver-cash-close.visual.cjs`: Chromium real y fixture RPC exclusivamente local.
- Este informe.

## Validación reproducible

Entorno PostgreSQL 17.12, contenedor `elara_0066_native_tax_point`, publicado exclusivamente en `127.0.0.1:15436`. Cada ensayo crea y elimina su propia base desechable. El runner no consume URLs remotas ni credenciales de producción. El ensayo 0050 carga 0001–0050; la regresión 0066 carga la base hasta 0065 y la migración corregida 0066, incluyendo su compatibilidad con el cierre 0050.

Con los runtimes locales ya disponibles (`ELARA_PGLITE_ROOT` para LinkeDOM/PGlite, `temp/operation-scope-runtime/node_modules/pg` para PostgreSQL y `ELARA_SUPABASE_SDK_FILE` para la copia local del SDK), ejecutar:

```powershell
node tests/service-pricing-0066.local.cjs
node tests/driver-cash-close.local.cjs
node --test tests/financial-close.test.cjs tests/driver-price.test.cjs
node tests/driver-cash-close.visual.cjs
node --test --test-concurrency=2 tests/*.test.cjs
git diff --check
```

Resultados:

- Específicas frontend: 36 aprobadas, cero fallos.
- PostgreSQL 0050: 24 escenarios aprobados: 16 funcionales, cinco concurrencias con backends independientes y espera real de bloqueo, dos guardias de aislamiento y uno de separación del commit operativo. Incluye pagos, CxC, caja individual/central, replays, impagos, permisos, RLS y rollback forzado.
- PostgreSQL 0066: 20 escenarios aprobados; incluye cierre 0050 con precio definitivo de 20 EUR, IVA, historial, permisos y QA/REAL.
- Chromium: seis anchos (320, 390, 640, 768, 1024, 1440 px), altura 520 px; sin desbordamiento horizontal, controles alcanzables, scroll interior, foco inicial, ciclo Tab/Shift+Tab, Escape/restauración de foco, parcial y exceso bloqueado. Capturas revisadas a 390 y 1440 px.
- Globales: 1.032 aprobadas, cero fallos, cero omitidas (449,9 segundos).
- `git diff --check`: correcto. Ningún cambio en `supabase/migrations`.
- Diez archivos ajenos: comparación SHA-256 antes/después, 10/10 idénticos. Evidencia local en `temp/cash-close-unrelated-before.json` y `temp/cash-close-unrelated-after.json`.

El primer ensayo añadido reveló un defecto de fixture (varias cajas centrales activas en la misma transacción). Se aisló cada variante con savepoint; no requirió modificar el producto ni los contratos SQL. Las adaptaciones de pruebas DOM se actualizaron al nuevo formulario y a las limitaciones de select/form de LinkeDOM. No se detectaron defectos SQL.

SHA-256 de 0066, intacto:

`6bb30b5a64aa39d1d07e72f9773100e16e321fbf1216e786af4435f974edfc0f`

## Límites y dictamen

Los datos mostrados son una lectura fechada, no una suscripción en tiempo real; cambios externos posteriores requieren refrescar. La confirmación relee el pendiente y el backend arbitra cualquier carrera posterior. El historial añade una consulta autorizada por servicio completado; queda pendiente evaluar un contrato por lotes sólo si el volumen lo justifica. La pérdida del sobre local o un estado ambiguo requiere revisión, sin habilitar un cobro nuevo a ciegas. La validación visual usa fixtures; no se ha ensayado una recepción real ni publicado esta interfaz.

**Dictamen: APTO como solución local preparada y validada.** No se instala ni publica automáticamente.

## Preparación de la publicación frontend autorizada

La intervención posterior autoriza un único commit y push normal a `origin/main`, exclusivamente de los ocho archivos enumerados arriba. La referencia de partida es `78669e8c65974b1b696edb3f94c282413b8ec5e5`, que contiene 0066 y coincide con `origin/main`; su workflow Pages `47437499643` terminó en `success`. No hay cambios en migraciones, contratos SQL, configuración de publicación, Auth o RLS, ni funcionalidades añadidas fuera del cierre de efectivo.

Se han repetido las 36 pruebas del flujo, las seis de empaquetado, los 24 escenarios PostgreSQL 0050, los 20 de 0066 y la revisión Chromium en seis anchos. El paquete completo arranca en Chromium con la pantalla de acceso, los 16 módulos esperados y cero llamadas a Auth/backend externo. Para este último ensayo se recuperó la dependencia pública Chart.js 4.4.0 que faltaba en la caché del harness; no se modificó el producto. La nueva finalización satisfactoria de la suite global es condición previa al commit.

El empaquetador conserva su lista explícita de 58 recursos. No es necesario modificar `manifest.webmanifest`: no cambian entradas ni rutas; el workflow genera el manifiesto SHA-256 de los recursos y despliega únicamente `dist/pages`. Hash agregado del frontend validado: `7ba57542ee130f69432bcac95455a7ebc09584c5d2063ce6bec9be618e97cf4c`. Las reglas existentes de `.gitattributes` preservan los bytes de los tres recursos frontend modificados. Los tests y este informe pueden estar en Git pero no forman parte del artefacto Pages. Secretos privilegiados, respaldos y evidencias privadas quedan excluidos.

La verificación posterior contrastará los 58 recursos públicos con el commit y probará esos mismos bytes en fixtures aisladas. No se realizará un cobro real para probar el despliegue. Queda pendiente observar dentro de una sesión real autorizada de conductor el historial y el formulario de SRV-000018, sin confirmar el cobro; las pruebas técnicas de parcial, exceso, cierre resuelto y respuesta incierta se realizan con datos sintéticos. El resultado efectivo de commit, workflow y recursos públicos se entrega al finalizar la publicación y no se presume en este registro previo.
