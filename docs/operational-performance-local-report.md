# ELARA Transport — Rendimiento operativo

**APTO LOCAL.** Validación del 29 de diciembre de 2026 sobre la base `1c09faaa0ff6405a58f2efdc4117898429985e98`. Candidato exclusivamente frontend; no se necesita una migración. No se ha accedido a producción, ejecutado migraciones remotas, realizado commit/push/despliegue ni activado automatizaciones.

La mejora está acreditada localmente. **No se garantiza una confirmación productiva inferior a un segundo:** las RPC conservan un coste SQL relevante y no se han medido red, dispositivo ni carga productivos durante esta tarea.

## Diagnóstico recuperado y causas

Se recuperó [el diagnóstico de rendimiento de 0097](0097-timeout-performance-diagnosis.md), que ya identificaba el ciclo de revisiones de aproximadamente diez segundos más latencia, las lecturas repetidas de CxC y la amplificación de evaluaciones de identidad/RLS. Sus observaciones históricas no se presentan como medidas actuales de producción.

El flujo vigente del conductor es `pointerup → completeActiveSlide → advanceRealDriverServiceProgress → advanceRealItinerary → advance_driver_itinerary`. Antes del cambio:

1. El gesto completo esperaba artificialmente **140 ms** antes de iniciar la acción REAL.
2. Tras confirmar la escritura, `loadDriverServices({force:true})` volvía a cargar el overview de todos los servicios y sus ubicaciones, precios, contexto de itinerario y contactos. El coste crecía con el historial. No era sólo una actualización del servicio activo.
3. La interfaz esperaba esa recarga completa para salir de «Actualizando». Un recibo persistido podía acabar presentado como progreso incierto por un fallo de una dependencia secundaria.
4. Las revisiones administrativas programaban otro ciclo diez segundos después de finalizar el anterior. El refresco por foco o eventos podía solapar otro ciclo. Los tickets descartaban respuestas antiguas, pero no evitaban el trabajo HTTP/SQL duplicado.
5. Los indicadores mensuales globales tenían su propio ciclo de 45 segundos, sin suspensión por visibilidad ni exclusión completa de solicitudes simultáneas.

La observación local separa dos causas: trabajo frontend/HTTP evitable y coste real de las funciones SQL de identidad/RLS. No se atribuye toda la demora al proveedor ni al renderizado.

## Cambios mínimos implementados

| Archivo destinado a producción | Cambio |
|---|---|
| `src/js/driver.js` | Inicia inmediatamente la acción REAL; muestra estado ocupado sin adelantar el estado confirmado; sustituye la recarga global por la lectura vigente del único itinerario afectado |
| `src/js/collection-reviews.js` | Ciclo de 30 s, una tarea en vuelo por panel, coalescencia de eventos, invalidación de snapshots anteriores a una mutación, pausa por visibilidad y limpieza al navegar/cambiar sesión |
| `src/js/settlements.js` | Indicadores administrativos a 30 s, una tarea en vuelo, eventos de actualización, pausa/reanudación controlada y limpieza al cerrar sesión |

El slider sigue enviando la misma solicitud versionada e idempotente. Valida recibo persistido, servicio y clave y **siempre consulta el itinerario vigente**, también en un replay, antes de proyectar el nuevo estado. Un recibo antiguo no sustituye un itinerario editado posteriormente. No se reutiliza el recibo para inventar un progreso actual ni se calculan hechos económicos en JavaScript.

La actualización queda vinculada al usuario, sesión de aplicación, cliente, servicio y revisión de vista. Una respuesta tardía de otra sesión o vista no vuelve a pintar ese contenido. Se invalida una carga global que pudiera sobrescribir el progreso confirmado; la navegación posterior conserva su carga autoritativa normal. Se mantiene la exclusión de dobles acciones.

Sin conexión conocida no se envía la acción. Un resultado desconocido conserva el sobre exacto para consultar/reintentar con la misma clave. El aviso a los ocho segundos informa de demora; **no** confirma, desbloquea para otro intento ni cancela una escritura que podría haber llegado al backend. Los rechazos de permiso/sesión fallan de forma conservadora. Un error de lectura posterior conserva la solicitud pendiente.

Los refrescos por mutación invalidan el snapshot anterior y agrupan varios eventos en una única lectura posterior. Foco y visibilidad se coalescen; una ocultación/reaparición rápida no deja el temporizador detenido. Al entrar en el módulo se consulta, y al abandonarlo se retira la tarea del panel. Una petición ya enviada puede terminar, pero no pinta datos de otro contexto ni inicia más páginas o ciclos.

No se añaden recursos públicos ni se cambia CSS, navegación de producto o reglas de negocio. Los seis archivos nuevos de `tests/operational-performance/` y `scripts/qa/review-operational-performance.cjs` son herramientas exclusivamente locales. En `tests/dashboard-collection-followup.test.cjs` se adapta únicamente el caso que exigía lecturas simultáneas al nuevo contrato de serialización, conservando el resto de sus bytes y cambios locales preexistentes. Se conserva la copia anterior en `temp/operational-performance/review-regression-before.cjs`; no queda una segunda suite duplicada ni una prueba antigua esperando indefinidamente una lectura que ahora debe compartirse.

## Comparación cuantitativa del navegador

Chromium real, gestos mediante eventos de entrada, controlador y renderizado reales, HTTP exclusivamente loopback. Muestra sintética: un servicio activo y cinco históricos. Se fija una demora por petición de 25 o 250 ms. Se instrumenta el controlador de recarga real; el transporte y las dependencias de datos son simulados. Las 17 peticiones corresponden a esta muestra instrumentada, **no** a un total universal del portal productivo; no incluyen la sincronización Auth global ni las comprobaciones adicionales de scope/paginación de datos reales.

| Ancho | Demora HTTP por petición | Antes: gesto → estado confirmado | Después | Peticiones antes → después |
|---:|---:|---:|---:|---:|
| 390 px | 25 ms | 460,9 ms | 84,6 ms | 17 → 2 |
| 390 px | 250 ms | 1.975,8 ms | 527,9 ms | 17 → 2 |
| 1440 px | 25 ms | 438,2 ms | 65,1 ms | 17 → 2 |
| 1440 px | 250 ms | 1.986,0 ms | 521,7 ms | 17 → 2 |

Reducción de peticiones en esta muestra: **88,2 %**. El nuevo camino tiene dos llamadas independientes del tamaño del historial: escritura versionada y lectura del itinerario actual. Las ramas de conflicto, conciliación y finalización tienen sus propias llamadas y no se cuentan como si fueran una transición normal de dos peticiones.

El renderizado instrumentado acumuló aproximadamente **3–5 ms** por transición; no explica los cientos/miles de milisegundos del flujo anterior. El estado ocupado se comprobó en el mismo evento del gesto, conservando la fase anterior hasta recibir la confirmación. Las muestras son comparaciones reproducibles, no percentiles ni una promesa de SLA.

Evidencia final: `temp/operational-performance/browser-5C8apJ/result.json`; log de validación `temp/operational-performance/validation-lnWgPo/browser.txt`.

## SQL, RPC, RLS y concurrencia

Se reutilizó el respaldo local cifrado ya existente, verificando hashes y descifrado mediante el runtime común. Se restauró en PostgreSQL **17.6.1.165**, red `none`, sin puertos y datos en tmpfs. Se aplicó únicamente en esa copia el SQL histórico aprobado de 0109 para alinear su versión. No se obtuvo respaldo remoto ni se abrió ninguna conexión productiva.

Dentro de transacciones aisladas se crearon servicios sintéticos directos y con dos paradas, identidad/sesión local y vehículo habilitado sólo para la muestra. Se midieron inicio, llegada a recogida, espera, embarque, llegada a parada, reanudación, llegada final, lectura vigente y replay. Cada muestra terminó en **ROLLBACK** y se compararon exactamente las huellas de todas las tablas originales inventariadas. Pagos, Caja y CxC del servicio permanecieron sin cambios durante el progreso. El contenedor se retiró al finalizar.

**34 medidas SQL satisfactorias**, con instrumentación de tiempo del servidor alrededor de las funciones y contadores de funciones de PostgreSQL:

| Operación | Rango SQL medido |
|---|---:|
| Inicio | 91–127 ms |
| Avance de itinerario | 555–1.127 ms |
| Lectura vigente posterior | 252–518 ms |
| Replay con la misma clave | 309–705 ms |

La pareja avance + lectura sumó aproximadamente **851–1.645 ms** de SQL en estas muestras, antes de añadir red/renderizado. **El SQL es idéntico antes y después**: estos tiempos no se presentan como una mejora del motor. El ahorro procede de dejar de solicitar las demás lecturas globales. La prueba HTTP con retardo artificial y la prueba SQL no se suman como si fueran una medición productiva extremo a extremo.

`pg_stat_xact_user_functions` confirma trabajo repetido de identidad/contexto/RLS: en el caso completo de dos paradas, incluidos preparación, avance, replay y lecturas, se observaron 22.888 llamadas a `current_auth_session_id`, 9.466 a `rls_current_app_user_id` y 184 a `rls_current_driver_id`. Son contadores agregados del escenario, no por transición; las funciones SQL inline pueden no aparecer y los tiempos inclusivos no se suman entre helpers. No se cachean esas autorizaciones entre peticiones ni se modifica RLS para mejorar la cifra.

Se conservaron los límites locales de 8 s por sentencia y 3 s de lock. La muestra secuencial aislada no demuestra ausencia de bloqueos históricos en producción. La concurrencia de doble acción y respuestas tardías se comprueba en navegador; se reutilizan además los casos nativos anteriores de 0105 de versión obsoleta, replay, permisos y carreras, cuyo SQL conserva el hash `295636fca751c4edfdac0e7422d9732f5ee50a23de1b5ed23455e013a53207f5`.

Evidencias: `temp/operational-performance/sql-JREBYh/result.json`, `stats-0.json`, `stats-2.json` y `temp/itinerary-progress-0105-native-safe.json`. Los intentos fallidos del harness se conservan; se corrigieron su contexto transaccional, llamadas multisentencia y adaptación del retorno TABLE de inicio, sin modificar auxiliares comunes ni funciones de negocio.

## Inventario de consultas recurrentes y excepciones

| Mecanismo | Antes | Ahora / justificación |
|---|---|---|
| Casos de revisión + estados + automatización + CxC del panel | 10 s después de terminar; foco/eventos podían solaparse | 30 s después de terminar; sólo panel vigente y pestaña visible; una tarea y un refresco posterior coalescido |
| Indicadores globales mensuales/CxC | 45 s | 30 s, visibles y con sesión administrativa; persisten al cambiar módulo porque pertenecen al sidebar global |
| Auth/contexto/revocación | 30 s visible, foco, visibilidad y eventos Auth | **Sin cambios**; mecanismo de seguridad con su protección de tareas en vuelo |
| Refresh de token / sincronización entre pestañas | Gestionado por Auth/SDK, BroadcastChannel o storage | **Sin cambios**; no se convierte en un sondeo de negocio de 30 s |
| Portal conductor: servicios, historial, finanzas, gastos y liquidaciones | Acceso al módulo y operaciones; sin sondeo propio de progreso | Se conserva; el slider actualiza sólo su servicio confirmado |
| Búsqueda de liquidaciones | Debounce de 250 ms | Sin cambios: responde a entrada, no es consulta periódica |
| Toasts, apertura de detalle de dashboard, aviso de demora y animación mock del slider | Temporizadores puntuales | Sin cambios de frecuencia de negocio; no son ciclos de consultas |
| Invitaciones y suscripción Auth de su página | Limpieza propia al abandonar la página | Sin cambios; fuera del portal operativo |

Reloj reproducible, un expediente pendiente y una página de CxC, sin latencia: revisiones **24 → 8 lecturas lógicas/minuto** (6 → 2 ciclos). Sin expedientes, estados/automatización no se consultan. Paginación y comprobaciones de scope pueden añadir peticiones: no se confunden con estas cifras lógicas. Los indicadores de Superadministración pasan teóricamente de 2,67 a 4 lecturas/minuto al unificar 30 s; se hace explícito ese incremento. El conjunto de ambos mecanismos pasa de aproximadamente **26,67 a 12 lecturas lógicas/minuto**, sin contar Auth ni eventos. En pestaña oculta, los refrescos no esenciales nuevos son cero; una consulta ya en vuelo puede concluir sin pintar ni reprogramarse.

No se han creado suscripciones Realtime ni cambiado mecanismos críticos de seguimiento o seguridad.

## Validación y seguridad

`node tests/operational-performance/validate.cjs`: **122 pruebas superadas, sin fallos ni omisiones**, ocho comparaciones de navegador, recorrido completo de paradas en 390/1440 px y reutilización explícita del benchmark SQL válido. Incluye:

- Directos, paradas añadidas durante el viaje, espera y reanudación, edición conservando la parada actual y recuperación tras recargar.
- Gesto real, respuesta visual inmediata, ausencia de confirmación optimista, doble acción con una sola escritura, pérdida de respuesta y replay sin duplicación.
- Conflicto `40001` sin escritura, desconexión conocida sin petición y descarte de respuesta de una sesión anterior.
- Apertura y confirmación del cierre mediante el controlador existente, importe sintético de 25 € conservado y estado completado recuperado tras recargar. Las reglas fiscales y económicas se ejercitan además en las regresiones de cierre y pagos 0109.
- Datos conservados ante error de lectura, invalidación de respuestas anteriores a una mutación, navegación, rol Administración/conductor, foco/visibilidad rápidos y cierre de sesión.
- Sincronización de manifiesto/filtros: 11 casos existentes incluidos en la batería. La composición permanece en 62 recursos; no se modifica el workflow.

No se repiten las 148 pruebas ni nueve escenarios del procedimiento de publicación. Se conservan instrucciones y auxiliares oficiales. Las migraciones históricas, `auth.js`, `supabase.js`, `operational-data.js`, las políticas y los contratos económicos permanecen intactos. El manifiesto de esta fase registra hashes y dependencias; los expedientes publicados anteriores no se reescriben para hacerlos pasar por evidencia del candidato nuevo.

Hashes y paquete candidato: [operational-performance-manifest.json](../scripts/qa/operational-performance-manifest.json). Es un expediente de validación local, no un manifiesto de ejecución productiva.

## Revisión local y límites

```powershell
node scripts/qa/review-operational-performance.cjs --open
```

Abre una URL loopback y una muestra persistente únicamente en ese origen local. Deslizar para llegar a recogida, iniciar con pasajero y llegar al destino; añadir paradas desde «Cambiar ruta» y comprobar espera/reanudación. Al finalizar aparece el cierre existente, con transporte económico simulado. Recargar conserva la muestra; «Reiniciar muestra» la limpia. El control de latencia admite conexiones lentas y «Perder próxima respuesta» permite comprobar el replay. Para cerrar el servidor: Ctrl+C. No se cargan credenciales, SDK ni endpoints productivos. El simulador y sus controles no forman parte del paquete público.

Regresiones: `node tests/operational-performance/validate.cjs`. Reproducción SQL opcional: añadir `--sql`; necesita Docker, la imagen ya disponible y acceso DPAPI del mismo usuario al respaldo local. El harness DOM utiliza el runtime local de linkedom existente o `ELARA_PGLITE_ROOT`. La revisión visual usa Chrome instalado.

Límites pendientes: distribución productiva de latencias/percentiles, redes y dispositivos reales, coste de paginación con otros volúmenes y perfil fino de SQL interno. Las dos RPC aún pueden superar un segundo de SQL; una optimización posterior del motor exigiría una migración nueva y regresiones de seguridad específicas, sin cambiar históricos. Esta entrega no afirma haber resuelto ese coste ni haber desplegado la mejora.

La entrada `run` del procedimiento consolidado v1 exige un SQL de migración. Una eventual publicación de este candidato exclusivamente frontend necesita resolver ese alcance en el procedimiento común con su validación específica; no se ha creado un instalador paralelo ni una migración artificial para eludirlo. Esta limitación de publicación no invalida las pruebas locales del candidato.

Se revisaron las [recomendaciones oficiales de RLS](https://supabase.com/docs/guides/database/postgres/row-level-security#rls-performance-recommendations) y el [changelog](https://supabase.com/changelog.md); no se cambió SDK, modelo de autorización ni configuración del servidor.

**APTO LOCAL. Detenido tras la validación; publicación pendiente de autorización independiente.**
