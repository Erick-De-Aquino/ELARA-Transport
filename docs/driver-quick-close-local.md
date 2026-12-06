# Servicio activo móvil y cierre rápido — preparación LOCAL 0071

Base: `bbe588eaf3e7a2603cdac9fb0f5f066c41c65555`, con contratos locales hasta 0070. Esta intervención no consulta ni escribe producción, no instala migraciones remotas y no crea commit, push o despliegue.

## Diagnóstico

`advanceRealDriverServiceProgress(..., 'finished')` abría `ElaraFinancialClose.open`. Si el precio era draft, `ElaraDriverPricing.render/execute` solicitaba fecha efectiva, evidencia y confirmación de tratamiento ordinario; ejecutaba primero `advance_driver_service_progress` y después `driver_finalize_service_price`. Finalmente abría otro formulario para `close_driver_service_financial`. Son contratos independientes con recuperación, pero no una única transacción para los tres efectos.

La pantalla activa repetía el precio entre estadísticas y bloque económico, mostraba PAX/maletas y reservaba unos 200 px para el radar. El pie quedaba después del contenido desplazable. Además, la hora programada aparecía bajo la etiqueta «Iniciado»: se corrige la etiqueta a «Programado», sin modificar la fecha.

## Solución

- La vista activa conserva destino/itinerario, identidad, teléfono, observaciones existentes, un bloque de precio previsto, mapas, incidencia y control de estado. PAX y maletas siguen en sus datos e historial; se retiran únicamente del bloque activo.
- Panel de altura dinámica `100dvh`, contenido secundario desplazable y pie independiente que no encoge. Radar compacto, teléfono con objetivos de 44 px y safe areas. No se modifican el umbral de deslizamiento (78 %), la cancelación del gesto ni la alternativa de teclado.
- Modal compacto: referencia, importe previsto IVA incluido y «Cobrado». Ese botón declara recepción real de efectivo y transporte ordinario terminado ahora sin anticipos. No hay un segundo formulario en el caso estándar.
- «Modificar precio» muestra total final y motivo obligatorio de al menos diez caracteres (0067). Volver descarta esos campos. Se preservan previsto original y actual, diferencia y motivo.
- «Otro cobro / no cobrado» permite declarar efectivo parcial/cero con motivo contractual. El pago parcial no cambia el precio. Un exceso se rechaza; no se contabiliza como propina ni como cambio automático de precio. Un total cero se resuelve mediante `no_charge`, sin pago ni movimiento ficticio.
- La vía «Finalizar sin registrar efectivo; revisión pendiente» sirve para anticipos, medios externos, finalizaciones registradas tarde, dudas fiscales o falta de precio fiable. Completa únicamente el estado operativo; deja el precio/cierre pendiente y no atribuye un devengo a la hora administrativa.
- Un precio ya definitivo o un servicio ya completado remite a la consulta/cierre existente, conservando el histórico. El flujo rápido no reescribe un precio definitivo previo.
- Foco inicial, trap de Tab, Escape, retorno al control de origen, foco durante procesamiento y resumen accesible al confirmar. `visualViewport` ajusta altura/posición ante teclado o desplazamiento del viewport. No se liberan las acciones de escritura mientras procesa.

## Backend y contratos

Migración aditiva: `20261206101131_0071_driver_quick_close`.

SHA-256 del SQL ensayado: `9a2f6849337c6962aed87272bd0f0d32fa11918ec91d077afcffb1b702f72dfd`.

Añade una tabla privada de recibos inmutables con RLS y sin privilegios directos para roles API, y dos RPC limitadas a `authenticated`:

- `driver_quick_close_service`: autoriza sesión, conductor y REAL; comprueba asignación vigente aceptada, versión 0068 y precio previsto esperado. Adquiere gates fiscal/vehículo y cuenta antes de servicio/finanzas, conservando el orden de caja de 0050. Solo admite un servicio en curso en su última etapa válida. Reutiliza 0063 para finalizar, 0067 para precio y 0050 para efectivo, dentro de una transacción. Auditoría o cualquier validación fallida revierte todos los efectos.
- `get_driver_quick_close_receipt`: lectura del resultado de la misma sesión de aplicación/conductor autorizado y clave. No confía en importes almacenados por el navegador como prueba del cobro.

La clave se persiste antes de enviar. Misma clave y payload devuelven el recibo; argumentos distintos se rechazan. Una segunda clave sobre un servicio completado no inicia otro cierre. Doble clic queda bloqueado en cliente; las sesiones concurrentes se serializan en PostgreSQL. Tras respuesta incierta se consulta primero el recibo y solo se puede reenviar el mismo payload. Solo un rechazo SQL conocido, con recibo ausente, permite corregir el intento; un código de gateway o desconocido sigue siendo incierto. Cambiar sesión/contexto/vista invalida respuestas tardías.

El orden de caja incluye el impago: 0050 también intenta bloquear la cuenta individual en ese caso. La coordinación la bloquea antes del servicio, aunque no vaya a crear un movimiento. La prueba nativa retiene esa cuenta en otra sesión y comprueba que el servicio todavía puede bloquearse con `NOWAIT` mientras el cierre espera; después libera la cuenta y confirma el impago. Así se comprueba el orden sin modificar 0050.

No se modifican funciones, firmas, triggers o migraciones anteriores de 0050, 0063, 0066, 0067, 0068, 0069 o 0070. Precio y cobro mantienen registros separados aunque su coordinación sea atómica. El único escritor del movimiento es 0050: cuenta individual del conductor que finaliza, sin ingreso duplicado en central ni generación de liquidaciones. Un parcial/impago conserva la cuenta por cobrar; la cobranza posterior corresponde al circuito administrativo existente. Las rendiciones consumen esas mismas fuentes.

## Fiscalidad y límites de la evidencia

0067 ya admite la atestación explícita del conductor sobre un transporte ordinario efectivamente prestado, sin anticipos, con fecha y evidencia; 0066 conserva historial de IVA, devengo y desglose inmutables. La nueva coordinación no elimina estas comprobaciones.

Para el flujo rápido, la atestación visible se vincula en servidor a la misma finalización: asignación, cierre 0063, evento `service_completed`, actor y clave. Se pasa a 0067 el `completed_at` real generado por el contrato operativo, nunca la fecha programada ni un campo fiscal libre del navegador. Se consulta el porcentaje vigente para ese instante y se conserva la referencia fiscal en el precio.

La hora de sistema por sí sola no prueba un transporte anterior. No se aplica esta inferencia a servicios ya completados ni al modo de revisión pendiente. En ese modo, la auditoría no afirma una prestación terminada ahora, la evidencia fiscal no se genera y el devengo queda sin determinar. Una atestación falsa o una clasificación equivocada del conductor no puede resolverse técnicamente: debe utilizarse la vía excepcional cuando no corresponda el supuesto ordinario actual.

El timestamp del clic solo limita solicitudes encoladas: máximo dos minutos de antigüedad y treinta segundos de adelanto. No determina el IVA. Una solicitud caducada exige consultar resultado/actualizar y una nueva confirmación válida; conviene mantener la hora automática del dispositivo. No se admiten escritura offline ciega, anticipos ni medios electrónicos inventados.

## Validación

- Regresión global sobre código congelado: **1141/1141**, sin fallos ni omisiones.
- Pruebas específicas finales: **68/68**. Incluyen cliente rápido, presentación/precio, recuperación 0050 y empaquetado.
- PostgreSQL nativo **17.12: 27 escenarios aprobados**, incluidos COMMIT, rollback, dos backends concurrentes y orden de bloqueo de impago/cuenta. Cero conexiones de producción.
- Chromium: **8 dimensiones** (320×568, 360×640, 390×844, 768×700, 1440×900, 568×320, 256×454 y 195×422), **12 escenarios** y reducción del viewport con campo enfocado. Tarjeta/slider y modal dentro del viewport, sin desbordamientos; Tab, Escape y foco comprobados. Los dos últimos anchos representan el espacio CSS disponible con zoom en pantallas pequeñas.
- Paquete local: **58 recursos**, SHA-256 agregado `93fe1916aaf7d01d529eaad66aeccf7eaf06313db46d0294ecd9303d067f4bff`. Verificado contra los archivos fuente actuales. Su campo source_commit identifica la base; el contenido modificado sigue sin commit.
- `git diff --check` correcto. **85 referencias protegidas y 14 archivos preexistentes sin seguimiento conservan sus hashes**; esto incluye los diez ajenos. HEAD y staging intactos.

Reproducción: configurar `ELARA_PGLITE_ROOT` con el runtime aislado y `ELARA_SUPABASE_SDK_FILE` con el SDK fijado que requieren las pruebas existentes; ejecutar `node --test --test-concurrency=2 tests/*.test.cjs`, `node --test tests/driver-quick-close.test.cjs tests/driver-price.test.cjs tests/financial-close.test.cjs tests/pages-package.test.cjs`, `node tests/driver-quick-close.local.cjs` y `node tests/driver-quick-close.visual.cjs`. El ensayo nativo exige el PostgreSQL loopback desechable descrito en su código.

Dictamen: **APTO para revisión e instalación posterior; exclusivamente LOCAL**. Evidencias completas en `temp/quick-close-*-final.log` y `temp/quick-close-global-frozen.log`. Capturas locales: `C:/Users/erick/AppData/Local/Temp/elara-quick-close-visual-WRfHTe`.

Las pruebas visuales usan un servidor HTTP loopback y respuestas RPC de prueba; no son verificaciones de producción. Las pruebas PostgreSQL ejecutan los contratos SQL reales en una base desechable de PostgreSQL 17.12 en `127.0.0.1:15436`, con COMMIT, rollback y backends independientes. No hay fallback a una URL remota.

Una regresión detectó colisiones de directorios `package-test-<pid>` por reutilización de PID en Windows. La prueba de empaquetado incorpora un UUID por ejecución, manteniendo las mismas aserciones y conservando todos los artefactos anteriores. También se configuraron las rutas locales del runtime y del SDK fijado que las pruebas existentes de Auth requieren; no se modificó Auth.

## Archivos

- `src/js/driver.js`, `src/js/service-pricing.js`.
- `src/css/pages.css`, `src/css/responsive.css`, `src/css/modals.css`.
- SQL aditivo 0071 indicado arriba.
- `tests/driver-quick-close.test.cjs`, `tests/driver-quick-close.local.cjs`, `tests/driver-quick-close.visual.cjs`.
- Regresiones ajustadas: `tests/driver-price.test.cjs`, `tests/financial-close.test.cjs`, `tests/pages-package.test.cjs`.
- Este informe y su manifiesto de hashes local.

## Instalación posterior — requiere autorización independiente

1. Revisar este informe y el manifiesto de hashes. Repetir pruebas pertinentes y `git diff --check`; conservar los archivos ajenos.
2. Confirmar destino Supabase y migraciones hasta 0070 mediante solo lectura; comparar las definiciones/permisos actuales de dependencias con la referencia ensayada. Si 0071 ya consta, no repetirla. Detenerse ante drift incompatible. Verificar propietario, `SECURITY DEFINER`, `search_path=pg_catalog`, ausencia de EXECUTE de PUBLIC/anon/service_role y concesión únicamente al rol API `authenticated` en las nuevas RPC; rechazar concesiones adicionales inesperadas.
3. Ejecutar el preflight vigente de libro financiero completo, cajas con movimientos y saldos legítimos, rendiciones, asignaciones y separación REAL/QA. No exigir caja vacía. Capturar huellas antes de servicios, asignaciones y finanzas, incluidos SRV-000018/19/20/22/23/24 y todos los registros existentes.
4. Generar respaldo fresco cifrado y verificar restauración recuperable en un entorno aislado. Sin este control no instalar.
5. Ensayar el mismo SQL exacto y verificar hash. Instalar exclusivamente 0071 con el procedimiento transaccional y registro de migración del proyecto; si el instalador ya engloba una transacción, tratar correctamente el `BEGIN/COMMIT` del archivo sin confirmar parcialmente. Ejecutar solo lecturas de comprobación y comparar las huellas previas/posteriores: la instalación no debe cambiar negocios ni históricos.
6. Publicar frontend después de verificar backend. El empaquetador existente incluye los mismos 58 recursos; no se requiere un nuevo script público ni cambiar su lista. Generar un paquete/manifiesto nuevo de la versión finalmente autorizada y verificar los recursos publicados por SHA-256.
7. Validar sesiones y modales sin confirmar operaciones reales. Las pruebas de servicio real controlado son una intervención posterior explícita; no se han realizado aquí.

Ante fallo transaccional: rollback, no publicar. Si falla solo Pages tras instalar, el frontend previo sigue usando contratos preservados; diagnosticar sin reinstalar 0071. Tras uso real, conservar recibos, auditoría y movimientos: no proponer borrar la tabla como reversión. Un rollback de frontend no revierte cobros confirmados.

## Riesgos pendientes

- No se ha probado en teléfonos físicos Android/iOS ni con sus teclados o lectores de pantalla reales. Hay pruebas Chromium de tamaños pequeños, horizontal, anchos equivalentes a zoom y reducción del viewport con un campo enfocado.
- La clasificación ordinaria/sin anticipos y la finalización actual requieren una declaración veraz del conductor. Los supuestos especiales deben permanecer fuera del flujo rápido.
- Las pruebas y el paquete son locales y sin commit. No acreditan instalación o funcionamiento autenticado de 0071 en producción.
