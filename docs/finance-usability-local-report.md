# Liquidaciones, Caja y portal del conductor — mejoras de presentación

**Dictamen: APTO LOCAL. Pendiente de revisión visual y autorización de publicación.**

Alcance `frontend`. Referencia: `docs/monthly-close-dec2026-final-technical-audit-20270101.md`. La compatibilidad se acredita contra la publicación confirmada de backend 0112 mediante fuentes y evidencias locales pinadas; no se ha consultado nuevamente producción.

## Diagnóstico y solución

| Mejora | Causa | Implementación |
|---|---|---|
| Historial de pagos extenso | El detalle mensual añadía una fila por cada fuente de custodia de `payments.sources` | Se presentan referencia, fecha/hora Madrid, compensación, entrega desde Caja central, total y observación. El mismo componente sirve a Administración y Conductor. No se renderizan las fuentes CASH en la presentación ordinaria; el contrato backend y sus asignaciones siguen intactos. |
| Saldo principal de conductores en Caja | La tarjeta destacaba el saldo bruto del libro, mostrando el pendiente en un texto secundario | El principal pasa a ser `pending_remittance` del lector autorizado `get_cash_custody_holders`, ya consumido por `ElaraReceivableCollections.holders`. Como secundarios se conservan el saldo antes de compensaciones y `payment_offset`. Se identifica como calculado, sin conciliación física. Si falta la lectura o el libro no concilia, se indica importe no disponible. La tarjeta central conserva su comportamiento. |
| Compensaciones ausentes del historial administrativo | Administración sólo leía `get_admin_cash_remittances`; el conductor ya combinaba rendiciones físicas con recibos de pagos | Se reutiliza `ElaraOperationalData.readAll`, con paginación completa, control de cambios de sesión/navegación y permisos/RLS existentes, para leer `settlement_payments` y `settlements`. Sólo se proyectan pagos 0109 completados con compensación positiva y documento autorizado. Cada pago produce una entrada SETPAY con conductor, fecha, importe compensado, liquidación, observaciones y «Sin entrega física a Caja central». |
| Mes inicial en Mis liquidaciones | Se inicializaba el mes actual en cada entrada al módulo | Se calcula el mes natural anterior en Europe/Madrid, incluido el cambio de año. Una selección manual válida se conserva en memoria durante la navegación y las actualizaciones, separada por identidad, contexto y conductor. No se cambia de período por existir una lista vacía. |

El historial administrativo mezcla ambas clases de registro en orden cronológico estable antes de filtrar y paginar. Conserva filtros por conductor, estado, fechas y búsqueda por referencias REM, SETPAY o liquidación asociada. Se añade «Compensación aplicada» como estado exclusivamente visual; no es un estado nuevo del backend. Los contadores y páginas se calculan sobre el conjunto filtrado. Las compensaciones no ofrecen acciones de recepción/verificación ni aparecen entre rendiciones físicas pendientes. Un recibo duplicado o una compensación sin padre autorizado provoca error de lectura, sin reconstruir datos.

No se han creado consultas SQL, tablas, RPC, permisos ni registros económicos. Las referencias complementarias existentes se conservan completas, conforme al contrato actual.

## Archivos

Código destinado a producción, únicamente:

- `src/js/settlements.js`: historial compacto y período inicial/manual del conductor.
- `src/js/cash.js`: jerarquía de tarjetas y proyección administrativa de compensaciones.

Herramientas internas:

- `scripts/qa/review-settlement-workspace-0112.cjs` y `tests/finance-usability.browser.js`: ampliación del simulador existente, sin crear un segundo servidor o una familia de simulación paralela. La fixture activa se ubica en `tests/`, admitido por el manifiesto frontend; se conserva intacta la fixture histórica `scripts/qa/settlement-workspace-0112.browser.js`, comprobada contra su hash aprobado.
- `tests/finance-usability.test.cjs` y `tests/finance-usability.visual.cjs`: regresiones específicas y navegación Chromium local.
- Este informe, `docs/finance-usability-publication.json` y `docs/finance-usability-evidence/`: manifiesto oficial, certificados, resultados, fuentes de compatibilidad, hashes y capturas.

**No se necesita migración SQL.** No cambian HTML, CSS, dependencias, configuración pública ni workflow.

## Validación

- **101 ejecuciones de regresión afectadas, todas satisfactorias**, incluyendo siete casos nuevos. El recuento incluye las pruebas compartidas registradas por los harness existentes; no equivale a 101 casos únicos nuevos. Se comprueban pagos completos/parciales, Caja, compensación, combinación, requisitos, concurrencia, idempotencia, permisos y conciliación del historial.
- Historial compacto comprobado en ambos perfiles con pagos de Caja, compensación y combinación; las 150 fuentes de una muestra permanecen en el objeto original y no se enumeran en pantalla.
- Historial administrativo con 26 compensaciones y una rendición física: orden, segunda página, búsqueda, filtros de conductor/estado/fechas, limpieza de filtros y ausencia de duplicados. Se rechazan recibos duplicados y documentos padres no confirmados.
- Tarjetas con compensación, sin compensación, pendiente cero y lectura incompleta; conservación de la tarjeta central. Se usan exclusivamente valores persistidos del lector de custodia, sin recalcular el pendiente.
- Fechas de cierre: frontera horaria de Madrid, diciembre/enero, año bisiesto y horario de verano. Selección manual conservada tras navegar y actualizar; otra identidad no hereda esa selección. La muestra permite consultar un mes vacío sin cambiarlo automáticamente.
- **16 superficies Chromium, ocho a 390 px y ocho a 1440 px**, con interacción por teclado/ratón en selectores y navegación; el cambio de mes adicional usa el evento DOM del campo. Sin desbordamientos detectados. Capturas revisadas de tarjetas, historial administrativo y detalle compacto. Son pruebas en navegador de escritorio con viewport móvil, no pruebas físicas Android/iOS.
- **11 pruebas de sincronización del workflow** satisfactorias. Paquete local: 63 recursos, exactamente dos modificados frente a la publicación 0112 y los otros 61 idénticos. Simuladores, fixtures, pruebas, documentación, credenciales y auxiliares internos quedan fuera de la lista pública cerrada.
- **26 comprobaciones PostgreSQL anteriores reutilizadas**, sin repetirlas: se verificaron las 11 huellas correspondientes a SQL, fixture, validador nativo, contrato instalado y resultado de la evidencia 0112. Las funciones backend y sus dependencias no se han modificado.

Durante la ampliación se corrigieron exclusivamente en el simulador tres deficiencias: navegación oculta por el sidebar responsive, ausencia del contenedor de acciones de cabecera requerido por Caja y filtrado del conductor contra el mes del reloj en vez del período real de cada registro de muestra. Cambiar explícitamente de escenario reinicializa sus datos; navegar entre módulos o perfiles conserva la muestra activa.

## Preservación y seguridad

No se ha accedido a producción ni a una base de datos remota. No se han ejecutado RPC de escritura, movimientos REAL, migraciones, commits, push o despliegues. SET-000008 y SET-000009 no han sido modificadas, recalculadas ni regeneradas por esta intervención.

Se mantienen el motor económico, redondeos, remuneración, IVA, liquidaciones, generación, aprobación, pagos, compensaciones, custodia, saldos de clientes, CxC, históricos, roles, permisos de escritura y políticas RLS. Las nuevas lecturas administrativas siguen pasando por el cliente autenticado y las políticas existentes; el join de presentación no amplía la autorización. Las pruebas conservan los objetos económicos originales y comprueban la ausencia de llamadas de escritura en la presentación de Caja. No se han activado automatizaciones.

Los importes del cierre sólo aparecen como ejemplos en la muestra interna. No hay constantes de Erick/Roner ni de sus importes incorporadas al código productivo.

## Revisión visual local

Desde la raíz del repositorio:

```powershell
node scripts/qa/review-settlement-workspace-0112.cjs --open
```

Dirección local: `http://127.0.0.1:41912/`. Se conserva el nombre del servidor existente por reutilización; no representa otra migración 0112.

El puerto 41912 estaba ocupado al intentar dejar abierta esta revisión. No se ha cerrado ningún proceso ajeno. Si sigue abierto el simulador anterior, detenerlo con Ctrl+C en su terminal y ejecutar el comando anterior para cargar el servidor y la fixture actualizados. La validación Chromium se realizó satisfactoriamente con instancias nuevas del mismo servidor en puertos locales libres.

1. Seleccionar **Cierre pagado y compensado (muestra)**. En Liquidaciones se abre Historial con dos documentos de muestra. Abrir Detalle → Historial de pagos: un pago compacto por documento, aunque su contrato local conserve 150 fuentes.
2. Entrar en **Caja** desde los controles superiores. Revisar las tarjetas: pendientes 365,54 € y 387,51 €, importes previos 550,00 €/580,00 €, compensados 184,46 €/192,49 €. Central: 55,00 €. Son datos sintéticos, no una conexión REAL.
3. En el historial administrativo filtrar por **Compensación aplicada**, conductor y referencia. Limpiar para ver también la rendición física de muestra. Las compensaciones no aparecen en pendientes por revisar.
4. Cambiar a **Conductor A/B**: Mis liquidaciones inicia en el último mes cerrado. Abrir Historial para usar el selector; elegir otro mes, navegar a Mis finanzas y volver para comprobar que se mantiene. Cada conductor sólo ve su propia muestra autorizada.
5. **Con registros**, **Sin custodia**, **Custodia superior a la deuda**, **Caja y custodia cero** y **Saldos cambiados** permiten revisar los demás casos. Las operaciones disponibles modifican exclusivamente la memoria de la muestra. Volver a seleccionar explícitamente otro escenario reinicia sus datos.

El servidor sólo admite GET desde loopback, sirve rutas cerradas y aplica CSP `connect-src 'none'`. `/config.js` devuelve 404. La revisión no necesita credenciales ni conexión productiva. Ctrl+C cierra el servidor.

## Manifiesto y hashes

Manifiesto `elara.publication.v1`: `docs/finance-usability-publication.json`, `scope: frontend`, baseline backend `20270101152936`. Certificación y planificación se realizan mediante `node scripts/publication.cjs`, sin ejecutar su entrada productiva.

| Artefacto | SHA-256 |
|---|---|
| `src/js/cash.js` | `6a2b0f087c13f47130edad8f58738715cbf1d3d6437494ee0dec25ca8e0dbf8e` |
| `src/js/settlements.js` | `a236d23d9b21704b0df3af4f165d1ccab2a4a7b292d3ff2df3f62baea2fabe76` |
| Paquete público local, 63 recursos | `6ead1e70c617dfc1e3a0e17bdbcdebbf8eb917c93fa624b966e22b561fa23b31` |

El índice `docs/finance-usability-evidence/hashes.json` recoge el resto de artefactos definitivos. `backend-compatibility.json` distingue expresamente evidencia histórica pinada de una comprobación nueva de producción. La publicación requerirá una autorización posterior ligada al manifiesto y los controles temporales correspondientes; no se ha iniciado.

La fuente de backend publicada en Git se acredita con SQL 0112 y el commit confirmado. Algunas fuentes históricas de contratos anteriores sólo existen como antecedentes locales; se conservan y pinan separadamente como dependencias de las pruebas reutilizadas, sin presentarlas como archivos incluidos en el árbol Git publicado. Esta distinción se comprobó con el gate común de conservación del backend, además del `plan` local y la sincronización de 65 rutas del workflow.

**APTO LOCAL.** Queda pendiente exclusivamente la revisión visual del propietario y, si procede, su autorización de publicación. No se han iniciado otras mejoras.
