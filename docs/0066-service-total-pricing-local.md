# 0066 — Precio total e IVA de servicios (solo preparación local)

La selecci?n fiscal original por fecha de finalizaci?n ha sido sustituida por el devengo revisado. Estado y validaci?n actual: [correcci?n de devengo](0066-tax-point-correction-local.md). Los resultados y el hash del apartado de validaci?n original se conservan como antecedentes, no certifican el paquete corregido.

## Comportamiento

Administración introduce el total acordado en EUR, IVA incluido. El formulario muestra base, porcentaje, IVA y total antes de confirmar. «Guardar precio acordado» conserva un borrador editable, sin finalizarlo. «Confirmar precio definitivo» fija el desglose. Ninguna de ambas acciones cobra ni liquida. El alta de servicio admite un total opcional; vacío conserva el contrato 0062 actual. Con importe utiliza una envoltura atómica de 0062: trayecto, paradas, cliente y precio acordado se confirman juntos o se revierten juntos.

El botón principal de precio utiliza el estilo primario, con apariencia distinta cuando está deshabilitado. El formulario reutiliza `modal--summary`, `field`, rejilla y acciones existentes. Conserva foco, teclado, Escape, scroll y retorno a la ficha; al guardar exige volver a consultar el estado financiero, evitando mostrar cifras anteriores como actualizadas.

## Contratos reutilizados y adaptación necesaria

Se mantienen sin cambios `admin_create_service_with_itinerary`, `finalize_service_pricing` y todos los contratos de 0050, cobros, CxC, cajas y liquidaciones. Se reutilizan las validaciones administrativas, la clasificación REAL, los componentes de precio y la recalculación financiera existentes.

La RPC antigua recibe base redondeada a céntimos y calcula IVA sobre esa base. No puede expresar todos los totales inclusivos: al 10 %, base 0,04 genera total 0,04 y base 0,05 genera total 0,06. Tampoco es seguro cambiar primero el porcentaje y esperar una recalculación AFTER cuando existe un CHECK inmediato que exige ya el IVA coherente. Por ello la nueva RPC persiste el desglose inclusivo completo en una única actualización; no cambia arbitrariamente la firma antigua ni finaliza prematuramente borradores.

Nuevas RPC:

- `get_service_tax_configuration()` — lectura administrativa del porcentaje y su historial.
- `admin_set_service_tax_rate(request_key, rate, effective_from, reason)` — exclusivamente Superadministrador, auditada e idempotente.
- `get_service_pricing_context(service_id)` — lectura REAL del precio acordado, definitivo y configuración.
- `admin_set_service_agreed_price(request_key, service_id, total, expected_total)` — borrador editable con control de concurrencia.
- `admin_finalize_service_total(request_key, service_id, total, policy_id, notes, review_id)` — finalización idempotente, sin cobro.
- `admin_create_service_with_agreed_price(...)` — envoltura atómica de 0062 con precio opcional.

Se añaden a `service_financials` el total acordado, modo de entrada, total inclusivo y referencia a la política. Se actualiza la vista scoped para incorporar esas columnas sin cambiar sus filtros/RLS. El CHECK fiscal conserva exactamente la fórmula antigua para `exclusive` y exige la fórmula inclusiva para los nuevos precios. La recalculación y la vista de integridad reconocen ambos modos. Los precios históricos y QA conservan el modo antiguo y todos sus valores. Ningún importe se migra o recalcula durante la instalación.

## IVA, vigencia e historial

Existe `finance.default_tax_rate`, inicializado históricamente a cero, pero es un parámetro genérico consumido por otros contratos. Se conserva intacto. La política específica de IVA de servicios reside en una tabla privada con RLS y sin accesos directos de los roles API. Se inicializa al 10 % al instalar, sin atribuirle vigencia anterior.

El porcentaje aplicable es el vigente en el servidor al finalizar el precio, independientemente de la fecha de creación, realización o programación del servicio. El borrador acordado no congela un tipo fiscal. El contrato de configuraci?n prospectiva permite cambios inmediatos o programados, nunca retroactivos; las nuevas versiones deben ser posteriores a todas las ya programadas. Su intervalo termina cuando empieza la versión siguiente. No se actualizan ni eliminan versiones por RPC. El historial conserva autor, fecha y motivo; cada cambio administrativo genera auditoría y recibo idempotente. El porcentaje y el desglose definitivos quedan congelados.

El formulario envía el identificador de política mostrado. Si cambia mientras está abierto o entra en vigor una versión programada, la confirmación devuelve `40001` y exige revisar el desglose. Este criterio temporal es una decisión de aplicación: **no determina ni sustituye las obligaciones fiscales legales**, ni afirma que 10 % corresponda a todos los servicios. Debe ser aprobado antes de instalar.

## Aritmética

Frontend: enteros `BigInt`, importes como cadenas decimales (coma o punto de entrada, sin separadores de miles); dos decimales para EUR y cuatro para porcentaje. Backend: `numeric` exacto. Límite 999.999.999.999,99 EUR. No se transmiten números monetarios binarios.

`base = round(total / (1 + IVA / 100), 2)`; `cuota = total - base`. Redondeo de mitades hacia arriba para importes no negativos. Así base más cuota siempre coincide con el total, incluidos 0,05 EUR. La cuota residual inclusiva puede diferir en un céntimo de redondear nuevamente el porcentaje de una base ya redondeada; no se oculta esa diferencia ni se inventa un recargo. La misma fórmula rige CHECK, recalculación, vista de integridad y previsualización. Ejemplo: 20,00 → base 18,18 + IVA 1,82 al 10 %.

## Concurrencia, autorización y respuestas inciertas

Solo READ COMMITTED para las nuevas mutaciones, siguiendo el patrón existente de operaciones serializadas. El cambio de IVA y la finalización comparten un bloqueo transaccional; la finalización bloquea después servicio y fila financiera. Los recibos por actor/clave rechazan cambios de payload y no repiten auditorías. La envoltura de alta comparte el bloqueo 0062 y rechaza adoptar un recibo histórico para añadirle precio implícitamente. El guard de precio protege columnas nuevas y el porcentaje inclusivo congelado. Se conserva la protección de pagos completados y los estados operativos prohibidos.

La interfaz bloquea doble envío antes del primer await, invalida sesión/ruta/cliente y descarta respuestas tardías. Ante resultado incierto conserva el importe y bloquea reenvío en el formulario: se debe cerrar y consultar el estado autoritativo antes de cualquier nuevo intento. Una respuesta mal formada nunca anuncia éxito. La confirmación visual tampoco sustituye la verificación financiera posterior.

## Instalación propuesta y reversión

Nada se ha instalado en producción. La migración local es `20261204154059_0066_service_total_pricing.sql`; se reproduce con `scripts/build-service-pricing-0066.cjs` exclusivamente desde la fixture 0065. SQL auxiliar en `scripts/sql/service-pricing-0066.sql`.

Antes de una futura autorización: revisar el SQL/hash final, aplicar el verificador de dependencias y ACL, obtener respaldo fresco restaurable, revisar política fiscal y preflight de producción. Instalar exclusivamente 0066 en transacción, verificar CHECKs, funciones, vistas, RLS/ACL, datos históricos y cero efectos financieros antes de COMMIT. Publicar coordinadamente el frontend, con su nuevo recurso explícito en el paquete reproducible (58 recursos). No publicar el frontend antes de instalar backend.

Ante fallo anterior al COMMIT: ROLLBACK, sin reintento automático. Después de uso real no se debe restaurar el CHECK antiguo, eliminar columnas o convertir totales inclusivos: algunos no son representables por la fórmula anterior. Ante una incidencia posterior, detener nuevas finalizaciones, conservar metadatos/recibos/historial y preparar una corrección hacia adelante. Restaurar un respaldo completo requiere autorización específica y reconciliar todas las operaciones posteriores; no es una reversión automática segura.

## Validación local

Pruebas reproducibles: `service-pricing-0066.test.cjs` (PGlite), `service-pricing-0066.local.cjs` (PostgreSQL 17 independiente en loopback), `service-pricing-presentation.test.cjs`, `service-pricing-presentation.visual.cjs`, y regresiones del asistente, creación embebida de cliente, Servicios y 0050.

Incluyen redondeos difíciles y 18.000 combinaciones de céntimos/tipos, igualdad total persistido/acordado, historial/vigencia, permisos, RLS, QA/REAL, precio opcional y sin precio, precio posterior a completed, pagos parcial/total/impago, recibos repetidos y carreras reales, fallos de auditoría con rollback, protección de snapshots y conservación de funciones ajenas. Cinco anchos: 390, 640, 768, 1024 y 1440, altura reducida de 520 px, scroll, foco, Tab/Shift+Tab y Escape.

Resultados: suite global 1017 PASS / 0 FAIL; tras el último ajuste de foco se ejecutaron las 23 pruebas afectadas, todas satisfactorias, incluida una regresión adicional (1018 casos distintos consolidados). PostgreSQL 17.12: 13 escenarios satisfactorios, con conexiones independientes y comprobación real del bloqueo. PGlite: 8 escenarios SQL. Pruebas visuales de precios y la regresión visual de Servicios: cinco anchos satisfactorios. `git diff --check` correcto. El primer intento global detectó dos expectativas antiguas (campo opcional y 58 recursos) y la ausencia de la variable del SDK offline; se corrigieron esas condiciones y se repitió la suite completa con resultado satisfactorio.

SHA-256 de la migración: `cd3ab4d63a74996155f015cffa74bb6dcdea0fc37ff82db01eb1d0ed493f5d0d`.

Archivos funcionales: `src/js/service-pricing.js` (nuevo), `src/js/services.js`, `src/js/financial-close.js` (delegación de precio, sin modificar 0050), `src/js/settings.js`, `src/index.html` y `src/css/modals.css`. El manifiesto `scripts/pages-package.json` incorpora el recurso nuevo. SQL, generador y plantilla se indican arriba. Pruebas nuevas `service-pricing-0066-*` y `service-pricing-presentation.*`; se adaptan `services-admin.test.cjs`, `service-create-wizard.test.cjs` y `pages-package.test.cjs`.

Dictamen local: **APTO para revisión y posterior solicitud de autorización de instalación**, sin autorización implícita de publicación. Quedan la aprobación del criterio temporal/fiscal, el preflight y respaldo de producción, la instalación autorizada y la validación autenticada posterior. No se modifican SRV-000018, SRV-000019 ni datos remotos. Los diez archivos locales ajenos conservan sus hashes. No hay commit, push ni deploy.
