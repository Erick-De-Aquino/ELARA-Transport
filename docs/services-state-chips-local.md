# Fase 2 — chips de Servicios y prioridad de alertas

Preparación exclusivamente LOCAL sobre `bcf3b36f64351ab25fec130615c29a64a712d40c`. No se consulta ni escribe producción; no hay migración, commit, push ni despliegue. La fase 3 no se inicia.

## Clasificación y orden

| Chip | Estados operativos reales | Orden |
| --- | --- | --- |
| Pendientes (predeterminado) | `pending`, `confirmed`, `in_progress` | Fecha programada ascendente, identificador ascendente |
| Finalizados | `completed` | Fecha programada descendente, identificador descendente |
| Cancelados | `cancelled`, `no_show`, `not_performed` | Fecha programada descendente, identificador descendente |
| Todos | Todos los registros autorizados, incluidos estados desconocidos | Fecha programada descendente, identificador descendente |

«Cancelados» agrupa operativamente los cierres sin prestación: no cambia «No presentado» ni «No realizado» a un estado cancelado persistido. Las tarjetas conservan sus etiquetas reales. Rechazos, caducidad y necesidad de reasignación siguen en Pendientes cuando el servicio permanece `pending` o `confirmed`.

En Pendientes, los atrasados preceden a los próximos porque se conserva una única cronología ascendente. Los servicios en curso no se desplazan a una prioridad inventada. No se oculta ningún atraso por antigüedad. Fechas ausentes, vacías o inválidas quedan al final en todos los chips; entre ellas se usa el mismo desempate por identificador. Se comparan instantes de `scheduled_start_at`; la visualización existente continúa en Europe/Madrid. No se utiliza creación ni actualización para ordenar.

Chips, búsqueda y filtros se aplican sobre el conjunto completo antes de paginar (25 registros). Los filtros y la búsqueda se conservan al cambiar de chip; la página vuelve a 1. Un chip incompatible con los filtros puede quedar vacío: se muestra el estado vacío existente. Los contadores del listado describen el conjunto filtrado por chip, no todos los registros cargados.

La selección se conserva en memoria durante la navegación y actualización, vinculada a usuario, sesión de aplicación y contexto. Una sesión nueva parte de Pendientes; recargar completamente la aplicación también parte de Pendientes, sin persistir preferencias en storage. Una petición externa de abrir un servicio selecciona explícitamente Todos y aplica la búsqueda del UUID, después abre su detalle. No altera ni reasigna el servicio.

## Dashboard

Las alertas conservan exactamente las condiciones de generación, cobertura, multiplicidad y contador. Orden: `critical` antes de `medium`, luego fecha ascendente, identificador ascendente y tipo. La clasificación refleja las categorías reales: servicio atrasado sin iniciar es crítico; pendiente de aceptación, próximo sin asignar y revisión de asignación son atención media. El tipo solo desempata después de la gravedad, fecha e identificador.

No se modifica `operationalDashboardModel` ni la ordenación de Próximos servicios. Los indicadores y filtros de la tabla secundaria conservan su semántica.

## Implementación

- `src/js/services.js`: clasificación, comparador, selección de sesión, chips y apertura externa.
- `src/js/operational-data.js`: punto de extensión opcional de agrupación para la presentación de Servicios, antes de paginar. Los demás módulos no lo activan. **`readAll` y `readAllPages` permanecen intactos.**
- `src/js/dashboard.js`: únicamente comparador de alertas.
- `src/css/pages.css`: chips con botones y colores del sistema existente, ajuste de línea, foco visible y estado activo.
- `tests/services-state-chips.test.cjs`: diez pruebas de integración nuevas.
- `tests/services-presentation.test.cjs`, `tests/dashboard-presentation.test.cjs`, `tests/navigation-load.test.cjs`: expectativas adaptadas al nuevo conjunto inicial. Las verificaciones de dependencias, concurrencia de lecturas y aislamiento QA se conservan.
- `tests/services-presentation.visual.cjs`: chips por teclado y capturas; las comprobaciones generales existentes seleccionan Todos explícitamente.

## Validación

Revisión definitiva de las dos expectativas en `tests/navigation-load.test.cjs`: la fixture tiene 32 servicios (5 pendientes, 5 confirmados, 5 en curso, 5 completados, 4 cancelados, 4 no presentados y 4 no realizados). El conjunto inicial autorizado es por tanto **15**, sin aplicar todavía el límite de página de 25. Antes se mostraban los primeros 25 de todos los estados. Solo se cambió ese número visible en dos aserciones; permanecen las lecturas de los 32 identificadores, las cinco consultas de cierre financiero, las dependencias REAL/QA y los puntos de sincronización que prueban el solapamiento de lecturas. Las pruebas nuevas de chips verifican además pertenencia por identificador y clasificación de los siete estados; no basta con que aparezcan quince tarjetas cualesquiera.

- **97/97** pruebas específicas y regresiones de Dashboard, Servicios, historial y estados visibles, sin fallos ni omisiones.
- **19/19** pruebas de carga/navegación repetidas tras adaptar las dos expectativas del tamaño del conjunto inicial (15 tarjetas pendientes en la fixture, antes 25 tarjetas de todos los estados).
- Chromium Servicios: **34 escenarios**, edición en 320/390/768/1440 px y presentación general en 320/390/640/768/1024/1440 px. Chips con Tab/Enter, estado presionado, foco y ausencia de desbordamiento. Se conserva detalle, historial y acciones con transporte de prueba local.
- Chromium Dashboard: **6 escenarios** en 320/390/640/768/1024/1440 px.
- **Regresión global definitiva: 1177/1177 aprobadas**, cero fallos, cancelaciones u omisiones; código de salida 0, duración 482198,6599 ms. Comando completo: `node --test --test-concurrency=2 tests/*.test.cjs`, con `ELARA_PGLITE_ROOT` y `ELARA_SUPABASE_SDK_FILE` configurados para los runtimes locales fijados. Se incluyen los 82 archivos `*.test.cjs` de la suite, sin exclusiones ni filtros de nombre. Log: `temp/phase2-global-definitive.log`. Incluye las regresiones de clasificación, orden, filtros, búsqueda, paginación, sesión, navegación desde Dashboard, alertas y Próximos servicios. No fue necesaria ninguna modificación adicional de código o pruebas durante esta validación definitiva.
- Antecedente conservado: la ejecución anterior dio 1175/1177 (`temp/phase2-global-final.log`); las dos expectativas de 25 tarjetas se adaptaron a las 15 pendientes de la fixture y su archivo pasó 19/19 antes de esta repetición global completa.
- Evidencias: `temp/phase2-evidence/320-chips.png`, `390-chips.png`, `768-chips.png`, `1440-chips.png` y `metrics.json`.
- Logs: `temp/phase2-targeted-final.log`, `temp/phase2-services-visual-final.log`, `temp/phase2-dashboard-visual.log`.

Las evidencias Chromium anteriores se mantienen válidas para las mismas fuentes: no se modificó frontend en esta validación definitiva. No se repitieron capturas ni se presentan como una prueba nueva en dispositivos físicos. Se confirma por comparación con HEAD que `readAll`/`readAllPages` y `operationalDashboardModel` permanecen idénticos a la base publicada.

La primera ejecución global se interrumpió: faltaba la variable del SDK de pruebas de invitaciones y su concurrencia predeterminada saturaba el entorno. Se repite con SDK fijado y concurrencia 2; no se cambia código para ocultar errores de entorno. La primera expectativa del ensayo nuevo de filtro se corrigió para localizar el filtro por su etiqueta: el motor omite filtros vacíos y no garantiza un índice fijo cuando solo se cargan servicios confirmados.

No hay cambios SQL ni modificaciones en formularios de cobro, RPC, RLS, permisos, auditoría, REAL/QA o contratos financieros/operativos hasta 0073. No se ejecutan escenarios de negocio contra servicios reales ni se repite el cobro de SRV-000021.

Integridad: inventario previo de **486 archivos**; ocho archivos existentes modificados dentro del alcance, **478 conservados byte por byte** y ninguna diferencia inesperada. Los **82 archivos de Supabase** permanecen intactos, al igual que los 14 archivos ajenos preexistentes y el informe de fase 1. HEAD e índice sin cambios. `git diff --check` correcto; Git avisa de una normalización futura LF/CRLF en `tests/services-presentation.test.cjs`, sin haber preparado ningún archivo en el índice.

## Bytes Git para la publicación posterior

Se ensaya un índice y almacén de objetos desechables bajo `temp`, con `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY` y acceso de lectura a los objetos originales. El índice real no se modifica ni se crea commit. El `git add` normal cambia únicamente finales de línea en `tests/dashboard-presentation.test.cjs`, `tests/navigation-load.test.cjs` y `tests/services-presentation.test.cjs`; los cuatro archivos frontend conservan sus bytes.

Como alternativa reproducible, se preparan en ese índice aislado los blobs originales mediante `hash-object --no-filters` y `update-index --cacheinfo`. Sus SHA-256 coinciden con los archivos de trabajo. El checkout con `core.autocrlf=false` y `core.eol=lf` reproduce los diez archivos exactamente; estas opciones se pasan solo al comando del ensayo, para representar el comportamiento Linux del workflow, sin modificar configuración global ni `.gitattributes`. No es una ejecución real de GitHub Actions.

El checkout predeterminado de Windows convierte a CRLF los dos archivos nuevos, `tests/services-state-chips.test.cjs` y este informe; la diferencia es únicamente de finales de línea. Para verificar bytes exactos en Windows debe usarse el checkout aislado con las opciones indicadas. El procedimiento de publicación deberá preservar los blobs originales y repetir la comprobación de índice/checkout antes del commit; no usar `git add` ciego y asumir igualdad.

El inventario definitivo con hashes de trabajo, blob del candidato, índice ordinario y checkout se entrega en `temp/phase2-publication-inventory.json`. El ensayo detallado está en `temp/phase2-git-byte-validation.json`. Estos archivos de evidencia están ignorados por Git y no amplían el paquete frontend.

## Límites y publicación futura

Los ensayos visuales usan Chromium y datos aislados; no acreditan un teléfono físico ni una sesión autenticada de producción. La lectura completa y paginada mantiene sus garantías y límites anteriores; no añade snapshot transaccional, realtime ni ordenación remota. Una reprogramación concurrente puede cambiar posiciones al actualizar, como corresponde al nuevo horario.

Tras autorización independiente: revisar únicamente este inventario y los hashes finales, repetir pruebas pertinentes y `git diff --check`, comprobar base remota compatible, generar el paquete público con su manifiesto actualizado, crear un único commit limitado, verificar blobs y checkout limpio, push normal y comprobar Pages success y SHA-256 de todos los recursos. Revisar la normalización Git de los archivos de pruebas antes del commit; no modificar configuración global ni ampliar el paquete sin justificación. No es necesaria instalación SQL.

La verificación autenticada posterior debe ser de solo lectura: chips, filtros, apertura desde Dashboard y orden de alertas, sin asignar, cerrar ni cobrar servicios. Si Pages falla, diagnosticar sin reinstalar ninguna migración.

**Dictamen definitivo: APTO para publicación, pendiente de autorización posterior.** Suite global completa 1177/1177; expectativas justificadas, regresiones aprobadas, integridad de los 478 archivos ajenos confirmada e inventario de bytes de trabajo/índice/checkout preparado. Se deberá seguir el procedimiento de conservación de blobs documentado antes de un futuro commit. No se publica en esta intervención. No comenzar fase 3.
