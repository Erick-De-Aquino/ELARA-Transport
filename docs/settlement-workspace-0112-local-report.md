# 0112 — Liquidaciones: Pendientes e Historial

**APTO LOCAL · PENDIENTE DE REVISIÓN VISUAL. No publicado.**

Intervención exclusivamente local del 1 de enero de 2027. No se ha accedido a producción, ejecutado el generador real, aprobado o pagado documentos reales, activado automatizaciones, realizado commit, push ni despliegue. Los registros SET-000008 y SET-000009 no han sido intervenidos; sus 51 servicios y 376,95 € se mantienen como antecedente de la generación ya acreditada, sin presentar una nueva consulta productiva.

## Diagnóstico y alcance

La lectura administrativa 0096 interpreta la ausencia de período como el mes actual y exige consultar un mes concreto. Una solución únicamente visual no podría ofrecer pendientes de todos los meses con paginación, búsqueda e indicadores completos. Descargar y unir páginas de cada mes en el navegador tampoco resolvería correctamente ese contrato.

Se prepara una publicación **`scope: mixed`**, aún no autorizada para ejecución. La migración aditiva `20270101152936_settlement_workspace_0112.sql` incorpora una RPC de lectura administrativa y un clasificador privado. Reutiliza `monthly_read_rows_0096` sin alterar su proyección económica ni sus capacidades. No cambia tablas, políticas RLS, fuentes económicas, RPC anteriores ni registros existentes. La entrada exige Administración o Superadministración y sesión autorizada; Conductor no puede utilizarla. La consulta del portal Conductor conserva el contrato 0096.

El frontend destinado a producción se modifica exclusivamente en `src/js/settlements.js` y `src/css/pages.css`. La ampliación final es de presentación, validación de formularios y selección; el SQL 0112 y los contratos económicos anteriores permanecen intactos. Se conservan byte a byte el flujo de pago y el ejecutor común de solicitudes idempotentes respecto al HEAD inicial `3015b2ad7b2fb9830286610a8e41475882512cca`. La integridad de las fuentes backend y de la evidencia nativa reutilizada está acreditada en `settlement-workspace-0112-evidence/preservation.json`.

## Comportamiento implementado

- Entrada predeterminada en **Pendientes / Todos los períodos**. Borradores, revisiones y aprobadas pendientes, incluidas las parcialmente pagadas, permanecen accesibles aunque cambie el mes.
- Orden de Pendientes por período ascendente; desempate por fecha de creación, tipo e identificador. Historial ordena primero los períodos recientes. La combinación incorpora un identificador único para estabilizar las páginas.
- Chips con los estilos existentes; selector de mes y año directamente visible y compacto, sin encabezado duplicado. Se conserva el selector mensual original del conductor.
- Búsqueda y filtros de conductor, tipo, documento, estado y situación de pago se aplican en PostgreSQL. Las opciones de estado se adaptan a cada vista. La página ordinaria contiene hasta 50 documentos; la RPC admite como máximo 200 por petición. Se mantiene la selección múltiple paginada y su límite existente de 200 aprobaciones por lote.
- Los indicadores agregan **todo el conjunto filtrado**, antes de paginar. En Pendientes separan borradores, revisiones, aprobadas, importe aprobado pendiente y servicios. Las remuneraciones de borradores no se suman a la deuda aprobada.
- Cambiar vista o período vacía la selección y deshabilita inmediatamente la aprobación múltiple. Las respuestas y selecciones asíncronas anteriores no recuperan documentos de la vista abandonada.
- Un pago parcial confirmado permanece pendiente. El pago completo desaparece de Pendientes y aparece en Historial después del resultado confirmado y la nueva lectura; no se anticipa el cambio por la propuesta del modal.

## Ajustes consolidados tras la revisión visual

### Selección y aprobación múltiple

El fallo de deselección era frontend: `selectAll(false)` vaciaba el mapa interno, pero no repintaba las casillas de las filas. Además, el checkbox general interpretaba la selección de la página visible como si fuera el conjunto completo. Ahora seleccionar/deseleccionar repinta las casillas, conserva el universo de elegibles consultado por páginas y muestra correctamente selección completa, parcial o vacía. Cantidad e importe proceden únicamente de las filas seleccionadas elegibles. Los controles generales y las casillas individuales se ocultan en Historial. Los botones deshabilitados tienen apariencia atenuada y bloqueo nativo.

Se detectó también una incompatibilidad del frontend inicial con «Todos los períodos»: construía `p_period` a partir del selector vacío. La aprobación individual deriva ahora el período del documento. El contrato backend existente exige **un único período por lote**: una selección de varios meses permanece visible con su cantidad e importe, pero se bloquea la aprobación y se indica seleccionar un único período, hasta un máximo de 200 documentos. No se divide silenciosamente el lote ni se ejecutan aprobaciones parciales. No se ha modificado ese contrato ni debilitado su atomicidad.

### Detalle y modales

El detalle contiene cabecera de referencia, conductor, período, tipo y estado; resumen compacto de bruto, base, remuneración, pagado y pendiente; y cuatro desplegables independientes: servicios, pagos, devengos/regularizaciones e historial/auditoría. Se recorren **todas** las líneas recibidas, sin recortes ni límite de ejemplos; se ha comprobado un detalle de 51 líneas. Los conceptos se presentan en filas compactas, adaptadas a dos columnas en móvil.

El JSON bruto y las huellas de snapshots no se muestran. Superadministración dispone de un desplegable cerrado con identificadores y versiones; Administración y Conductor no reciben ese control visual. No se ha cambiado lo que cada perfil puede consultar en backend: snapshots y auditoría siguen conservados bajo los permisos existentes. Los textos técnicos conocidos se traducen en la presentación y los errores de operación se expresan en español, conservando códigos y detalles utilizados por el control de errores. Las observaciones introducidas por usuarios no se reescriben.

Las reversiones autorizadas se sitúan dentro de «Acciones del devengo» y conservan el modal independiente, motivo y confirmación expresa. Se mantiene la conciliación autorizada. Notas, revisión y aprobación comparten cabecera identificativa, totales cuando corresponde, confirmación específica y footer de acciones. Los botones permanecen deshabilitados sin confirmación, sin motivo válido cuando es obligatorio o durante una operación. Los datos se congelan durante el envío y se conserva la solicitud original si la respuesta es incierta.

Generar liquidaciones incorpora confirmación explícita y queda deshabilitado sin devengos pendientes o ante bloqueos de la previsión. Se consideran fuentes y eventos pendientes, no solo el total monetario: una regularización no queda descartada únicamente por tener importe neto cero. Las RPC y las validaciones backend no cambian.

### Referencias complementarias: diagnóstico y propuesta pendiente

**COM-UUID no es exclusivo del simulador.** La proyección publicada de `elara_private.monthly_read_rows_0096`, incluida su definición posterior de 0109, construye `human_code` como `'COM-' || c.id::text`. Esta intervención conserva íntegra esa referencia, permite su ajuste de línea y no trunca UUID.

Propuesta para una autorización posterior: añadir a la complementaria una referencia humana persistente y única del tipo **COM-000001**, asignada transaccionalmente en backend reutilizando el mecanismo `next_human_code` tras validar su registro de prefijo y concurrencia. Exigir unicidad, inmutabilidad e idempotencia; mantener el UUID como identificador de relaciones y solicitudes. Las referencias históricas deben conservarse sin renumeración automática. Harían falta una ampliación de esquema y contrato expresamente autorizada y regresiones específicas. **No se implementa en 0112.**

### Historial de pagos: causa y conciliación

El simulador declaraba 20,00 € pagados en la cabecera de la complementaria de 35,11 €, pero inicializaba `receipts` vacío. Por ello solo aparecían los nuevos pagos. **Es un defecto de preparación de la muestra.** La función real `get_settlement_payments_0109` consulta todos los registros del contrato 109 del documento, ordenados por fecha e identificador, sin límite de página ni filtro que excluya pagos anteriores. No se ha encontrado esa exclusión en el frontend ni en dicho contrato.

La muestra incorpora ahora un **registro inicial explícito y sintético** de 20,00 €, separado de los dos pagos nuevos; los demás pagos iniciales de muestra están también declarados. Los saldos de apertura representan el estado posterior a esos registros. La preparación comprueba su conciliación y falla si es incoherente: no reconstruye movimientos a partir de un saldo. Esto no crea movimientos históricos ni escrituras en ninguna base de datos real.

El detalle muestra todos los pagos devueltos y contrasta su suma exacta con el importe pagado. **20,00 + 10,11 + 5,00 = 35,11 €**, tres registros únicos, pendiente cero. Si faltase uno, muestra una advertencia y los registros recibidos, sin inventar el faltante. Los documentos heredados sin detalle de pagos 0109 se identifican como tales y remiten a su auditoría; no se inventa una equivalencia con pagos nuevos.

### Históricos

No se modifican estados persistidos. Los registros heredados `generated` y `submitted` continúan en Pendientes, identificados mediante **Históricas pendientes** y su estado real; no equivalen a deuda aprobada. Los documentos efectivamente saldados aparecen en Historial, incluidos los históricos satisfechos íntegramente mediante compensación registrada.

Los anulados, rechazados y aprobados no pagables se conservan en Historial como **Archivo · sin nuevo pago**, separados de **Saldadas** y con el indicador **Archivo sin pago**. De este modo no desaparecen ni se presentan como pagados. Historial distingue **Pagos registrados** de **Compensación histórica**, cuando esta última existe; no atribuye una compensación antigua a un nuevo pago. Los negativos pendientes de revisión siguen requiriendo gestión.

## Validación local

| Evidencia | Resultado |
|---|---|
| Regresiones UI 0096/0107/0108/0109 y nueva vista 0112 | 132 ejecuciones, 63 pruebas distintas, 0 fallos; el arnés histórico compartido repite pruebas al importarse |
| PostgreSQL nativo, copia restaurada 0111, contenedor sin red | 26 comprobaciones previas reutilizadas tras verificar sus pines y dependencias; no se repiten ni se presentan como una consulta nueva |
| Chromium a 390 y 1440 px | 28 superficies verificadas, interacción de ratón y teclado, sin desbordamiento horizontal |
| Paquete público local | 63 recursos; solo cambian `css/pages.css` y `js/settlements.js` respecto al paquete publicado de referencia |
| Publicador común | Sin modificaciones; se conserva su digest acreditado |

Las pruebas nativas cubren 120 documentos en tres meses de distintos años, páginas estables sin solapamiento, filtros, búsqueda fuera de la primera página, agregados completos, revisiones, deuda parcial, pago íntegro, históricos y archivo. Contrastan también la proyección **real existente** con la nueva envoltura, manteniendo importes, snapshots y capacidades; deniegan el acceso del conductor, la ausencia de sesión y parámetros inválidos, y comprueban los privilegios de ejecución mínimos.

La huella de movimientos de Caja, pagos, rendiciones, asignaciones/compensaciones y cuentas por cobrar coincide antes y después de las lecturas. El ROLLBACK devuelve la copia aislada a su estado inicial. Las regresiones de aprobación y pago conservan confirmación, justificación, permisos, versiones, concurrencia, idempotencia y tratamiento de respuestas inciertas. La adaptación del arnés histórico cambia únicamente la envoltura de lectura; las comprobaciones de las operaciones económicas siguen utilizando sus contratos originales.

En Chromium se han utilizado los controles renderizados: chips, selector mediante teclado, paginación, seleccionar/deseleccionar todo, detalle y despliegue de sus 27 servicios, modales individuales y múltiples, generación sin devengos, pago simulado parcial/completo y conciliación del historial de tres pagos. Las capturas y resultados quedan en `settlement-workspace-0112-evidence/`. Son pruebas de navegador con tamaños de pantalla emulados, no pruebas físicas en móviles. La evidencia PostgreSQL del contrato backend se conserva separada del modelo del simulador.

## Botón Generar liquidaciones — contrato conservado

El mecanismo existente está implementado y su utilización real de diciembre ya consta en `monthly-generation-dec2026-result-20270101.md`. Esta intervención no lo ha vuelto a ejecutar en producción.

| Aspecto | Comprobación |
|---|---|
| Perfil | Solo Superadministración; tanto el botón como las RPC lo restringen |
| Períodos | Meses completos desde diciembre de 2026 hasta el último mes cerrado; rechaza el mes abierto y el futuro |
| Reloj | El backend determina el cierre mediante Europe/Madrid; el reloj del navegador no autoriza el período |
| Previsualización | `preview_monthly_generation_0107`, con conductores, servicios, importes, bloqueos y huella de versión |
| Confirmación | Expresa, seguida de `generate_monthly_period_0107`; no hay inserciones directas desde el frontend |
| Motor | Reutiliza los generadores y conciliadores oficiales existentes, sin cambiar cálculos |
| Atomicidad y concurrencia | Serialización del período, revalidación de la previsión y transacción del lote; una previsión obsoleta requiere volver a consultar |
| Idempotencia | Clave de solicitud conservada ante resultado incierto y protecciones de fuentes/documentos contra duplicados |
| Enero de 2027 | A partir del 1 de febrero, Europe/Madrid, será el último mes cerrado y podrá generarse desde la interfaz, sujeto a permisos, devengos y ausencia de bloqueos; no depende de Codex ni Cron |

Se ha unificado la presentación y reforzado su validación visible según esta autorización. No se ha alterado su motor, activado el coordinador mensual, Cron o el límite de inicio tardío. Se reutilizan sus antecedentes y fuentes backend intactas, además de las regresiones UI directamente afectadas.

## Revisión visual disponible

Desde la raíz del repositorio:

```powershell
node scripts/qa/review-settlement-workspace-0112.cjs --open
```

Dirección local: `http://127.0.0.1:41912/`. Detener con Ctrl+C. El servidor escucha exclusivamente en loopback, sirve una lista cerrada de recursos y usa CSP `connect-src 'none'`. No carga credenciales ni un cliente Supabase remoto.

La muestra incluye pendientes de 2025, diciembre de 2026 y enero de 2027, revisiones, pagos parciales, saldadas y archivo heredado. SET-000008 y SET-000009 usan **UUID y referencias de servicios sintéticos**, con las 27 y 24 filas completas. Para que las cabeceras y los desgloses sean coherentes se reutilizan fechas e importes del informe local de auditoría existente, sin recuperar datos productivos nuevos ni reproducir los registros originales, relaciones o snapshots completos.

Notas, revisión, aprobación y pagos actúan exclusivamente sobre la muestra en memoria, conservada al cambiar de perfil o navegar. Cambiar explícitamente el escenario la reinicia. «Caja y custodia cero», «Sin custodia», «Custodia superior a la deuda», «Saldos cambiados», «Vacío» y «Error de lectura» permiten revisar variantes. La generación de muestra ofrece una previsión sin devengos pendientes y permanece deshabilitada; las regularizaciones/reversiones conservan la presentación de su confirmación, pero no ejecutan el motor económico en el simulador. No se ha creado una herramienta alternativa ni duplicado ese motor.

Para repetir el caso de historial: reiniciar «Con registros», seleccionar diciembre de 2026 y abrir la complementaria de 35,11 € con 20,00 € ya pagados. Desmarcar custodia y registrar 10,11 €, después 5,00 €. En Historial, su detalle debe mostrar los tres pagos y «Historial conciliado».

## Hashes, manifiesto y límites

El inventario definitivo está en `settlement-workspace-0112-evidence/hashes.json`; incluye artefactos, pruebas, resultados y capturas. `settlement-workspace-0112-publication.json` declara el alcance mixto y permite `plan` mediante el publicador oficial. El catálogo base procede de la **copia aislada 0111**, no de una observación productiva nueva. La validación Auth queda expresamente pendiente.

El paquete local contiene 63 recursos y conserva los filtros vigentes del workflow, sincronizados con las 65 rutas de recursos y construcción. Simuladores, pruebas, informes, SQL, credenciales y herramientas internas quedan fuera del paquete. Hash del conjunto público: `8640d7c2ad25f546b8ce693a08b52ad460396604fe6f365b5149c6d698c9c0e2`.

No se ha realizado un ensayo de publicación productiva ni se declara vigente un respaldo, Auth o preflight de producción. Tras aprobación visual y autorización de publicación habrá que ejecutar el circuito **mixto** completo: reconciliación productiva, respaldo cifrado fresco, restauración, controles temporales, migración transaccional, COMMIT y verificación pública. El frontend requiere instalar 0112; ante su ausencia falla de forma explícita, sin recurrir a listados incompletos.

**Resultado: APTO LOCAL, pendiente de aprobación visual expresa. Producción y automatizaciones sin intervención.**

Referencia técnica: el orden único y explícito evita la paginación indeterminada advertida en la [documentación oficial de PostgreSQL sobre LIMIT/OFFSET](https://www.postgresql.org/docs/current/queries-limit.html).
