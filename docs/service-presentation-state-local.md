# Estado visible de los servicios — validación local

## Alcance y diagnóstico

Servicios y Próximos servicios destacaban `operational_status` directamente. Por eso dos servicios operativamente `confirmed` parecían iguales aunque uno estuviera pendiente de aceptación. El filtro y los contadores de Servicios reproducían esa ambigüedad. La vista `v_admin_service_overview` solo incorpora asignaciones pendientes, aceptadas o con reasignación requerida; un rechazo no puede deducirse de la ausencia de asignación en esa vista.

La corrección es exclusivamente frontend. No se crean estados persistidos, migraciones, RPC de escritura ni cambios en los contratos 0050/0063/0066/0067/0068. No se han consultado ni modificado registros de producción durante esta intervención. Los casos con códigos de servicios reales se reproducen con fixtures locales, sin utilizar sus UUID reales.

## Regla y precedencia

1. El estado operativo `in_progress`, `completed`, `cancelled`, `no_show` o `not_performed` prevalece sobre cualquier asignación, incluso ausente, histórica o contradictoria. Se presenta como En curso, Completado, Cancelado, No presentado o No realizado.
2. Solo para `pending` y `confirmed`, se combina la asignación actual con el estado operativo. Sin conductor ni asignación: Por asignar; asignación pendiente: Por aceptar; asignación aceptada: Confirmado.
3. Rechazada, caducada o con reasignación requerida: etiqueta explícita y «Revisar y reasignar el servicio». No se deduce una caducidad de la fecha programada ni del reloj: el esquema vigente no proporciona una caducidad automática de aceptación; `expired` tiene tratamiento defensivo si una fuente autorizada lo proporciona.
4. Asignaciones activas múltiples, discrepancias entre la vista y las asignaciones leídas, referencias incompletas o estados desconocidos: Revisión necesaria. No se supone aceptación ni se corrigen datos.
5. Si no hay asignación actual, se utiliza el último registro cronológico autorizado para detectar rechazo/caducidad. Una nueva asignación prevalece sobre un rechazo anterior. Un empate cronológico sin asignación actual exige revisión. No se reconstruye el estado actual a partir de un nombre o de `accepted_at` histórico.

El detalle distingue «Estado operativo» y «Estado de asignación». Cuando no hay asignación activa, identifica el último registro histórico y su UUID. El historial de transiciones conserva los estados internos originales.

## Lecturas, actualización y concurrencia

`ElaraOperationalData.servicePresentation` centraliza etiquetas, claves de filtro, tonos y acciones administrativas para Servicios y Dashboard. `servicePresentationRows` enriquece la vista con lecturas paginadas de `service_assignments`, acotadas por `service_id` en lotes de hasta 100 y sujetas al mismo contexto autenticado y exclusión REAL/QA. No hay una consulta por tarjeta. Los registros QA de asignación no se usan como evidencia de aceptación o rechazo.

Se conservan los guardas de generación, sesión y navegación. Las respuestas antiguas se descartan; los errores de lectura son errores visibles, no resultados vacíos ni una falsa etiqueta Por asignar. Una discrepancia entre las dos lecturas impide afirmar Confirmado; Actualizar permite obtener una nueva lectura. No se presenta la combinación de peticiones HTTP como una instantánea transaccional.

La navegación, Actualizar y el evento existente `elara:services-updated` recargan desde las fuentes autorizadas. Las operaciones administrativas mantienen su recarga confirmada existente. Una aceptación o renovación se representa tras la siguiente lectura; no se hace una transición optimista. No se añade suscripción Realtime ni sincronización automática entre sesiones distintas: los cambios realizados por otro operador requieren Actualizar o volver a entrar en la pantalla.

## Pantallas e indicadores

- Servicios: estado visible destacado, filtro por ese mismo estado y contadores del conjunto filtrado: total, por asignar, por aceptar, confirmados, revisar asignación, en curso, completados y cancelados/sin realizar. Se sustituye expresamente la antigua clasificación exclusiva por estado operativo.
- Dashboard: Próximos servicios y la tabla secundaria emplean el mismo estado visible; se conservan filtros de cliente y conductor. Las alertas añaden revisión de asignación dentro de su horizonte vigente de 24 horas.
- Los cinco indicadores del Dashboard conservan sus cálculos: agenda de hoy en Madrid (todos los estados), en curso ahora (cualquier fecha), sin asignación actual hoy, aceptación pendiente hoy y cancelados de hoy. Son indicadores distintos y no sumables. El texto existente lo explica; no se convierte Servicios hoy en un contador de confirmados ni se retiran rechazos de la agenda. Una alerta de revisión puede coexistir con la de servicio sin asignación o de hora superada.
- Conductor: se mantienen Por aceptar y Confirmado para las asignaciones normales. Se priorizan estados operativos terminales sobre asignaciones residuales y se muestra Completado para `completed`. Se conservan las claves internas del adaptador, las acciones y el formulario financiero.

## Validación

Ejecuciones y evidencias locales en `temp/presentation-state-*.log` (no publicarlas como recursos del sitio). Incluyen pruebas de presentación, filtros, contadores, rechazo/reasignación, renovación de aceptación, lectura concurrente contradictoria, respuesta tardía, sesión, REAL/QA, navegación, historial, contratos de edición y regresiones financieras existentes.

Chromium aislado usa fixtures sin credenciales ni red de Supabase. Se comprueban etiquetas, desbordamientos, acciones, navegación con Tab y los modales existentes en móvil y escritorio. Los scripts visuales conservan capturas y métricas en el directorio temporal indicado por su salida.

Resultados específicos: **128/128 aprobados** en `temp/presentation-state-final-specific.log`. Incluyen los ocho casos nuevos del clasificador y las regresiones existentes de Servicios, Dashboard, Conductor, historial, navegación y edición.

Chromium: **320, 390, 640, 768, 1024 y 1440 px**, tanto Servicios como Dashboard. Los estados de las tarjetas, filtros, contadores y botones se conservan; Tab mantiene navegación utilizable. Se ejecutan además los doce escenarios existentes del modal de edición (tres situaciones de asignación en cuatro anchos). No hay desbordamientos ni etiquetas recortadas en los controles comprobados. Se inspeccionaron capturas móviles y de escritorio; esa inspección detectó el recorte de las etiquetas del Dashboard, corregido con un estilo acotado al panel y una aserción de límites de cada etiqueta. Evidencias: `temp/presentation-state-services-visual-final.log` y `temp/presentation-state-dashboard-visual-final.log`.

La primera ejecución global terminó con 1082 aprobadas y una expectativa obsoleta de `navigation-load.test.cjs` que prohibía leer asignaciones desde Servicios. Se sustituyó por la exigencia de una lectura acotada por lote; su nueva ejecución aislada es satisfactoria. La ejecución global final, sobre la versión definitiva, termina con **1086/1086 aprobadas, cero fallos, cero omitidas**, en `temp/presentation-state-global-final.log` (447,6 segundos). `git diff --check` es satisfactorio.

Los diez archivos ajenos conservan exactamente sus SHA-256 de referencia. Los cinco SQL financieros/de asignación protegidos no presentan diff; 0066, 0067 y 0068 conservan sus hashes autorizados. No cambian `financial-close.js` ni `service-pricing.js`. Comprobación local: `temp/presentation-state-integrity.json`.

Archivos del encargo:

- `src/js/operational-data.js`, `src/js/services.js`, `src/js/dashboard.js`, `src/js/driver.js`.
- `src/css/pages.css` (distribución legible de Próximos servicios en paneles estrechos).
- `tests/service-presentation-state.test.cjs` (nuevo).
- `tests/services-presentation.test.cjs`, `tests/dashboard-presentation.test.cjs`, `tests/dashboard-panels.test.cjs`, `tests/navigation-load.test.cjs`, `tests/driver-price.test.cjs`.
- `tests/services-presentation.visual.cjs`, `tests/dashboard-presentation.visual.cjs`.
- Este informe.

## Procedimiento de instalación futura

No se ha instalado ni publicado esta corrección. No requiere SQL.

1. Revisar únicamente el diff de los cuatro módulos frontend, el estilo acotado de `pages.css`, pruebas relacionadas y este informe; volver a comprobar los diez archivos ajenos contra su referencia SHA-256.
2. Repetir las pruebas con las dependencias locales del proyecto y `git diff --check`; comprobar que migraciones y formulario financiero siguen intactos.
3. Con autorización posterior de publicación, preparar el paquete mediante el mecanismo del proyecto, actualizar su manifiesto si procede, crear un commit limitado y publicar el frontend coherente con 0068.
4. Verificar los recursos públicos contra el paquete aprobado y realizar comprobaciones autenticadas de solo lectura: servicio pendiente Por aceptar, aceptado Confirmado, detalle con estados internos separados, móvil/escritorio y filtros. Las mutaciones de aceptación/reprogramación deben probarse en entorno aislado; no utilizar servicios reales para esas pruebas.
5. Recuperación frontend, si fuera necesaria: publicar el paquete frontend anterior mediante el procedimiento habitual. No requiere cambios de base de datos.

Limitación: las comprobaciones funcionales de esta intervención son locales; no se afirma una validación autenticada de producción ni que los datos remotos hayan cambiado de estado.

**Dictamen: APTO para revisión y publicación posterior autorizada.** Corrección preparada y validada localmente; sin commit, push ni despliegue.
