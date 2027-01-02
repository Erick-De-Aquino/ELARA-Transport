# Caja y Reportes — 0113 · intervención local consolidada

**Resultado: APTO LOCAL, pendiente de revisión visual y autorización de publicación.**
Fecha: 02/01/2027, Europe/Madrid. Alcance **mixto**: presentación HTML/CSS/JavaScript y un único contrato SQL aditivo de lectura. Sin commit, push, despliegue, migraciones remotas, cambios de configuración ni escrituras productivas.

## Diagnóstico acreditado

Se reutilizaron los informes del cierre validado y de usabilidad financiera. Una lectura acotada, repetible y `READ ONLY`, capturada el 01/01/2027 a las 22:47:21 UTC, permitió contrastar contratos, servicios, cierres, asignaciones e historial. La evidencia completa queda en `temp/cash-reports-diagnosis-readonly.json`; no se incorpora al paquete público. Es una observación histórica, no una nueva auditoría económica ni una condición sobre los saldos actuales.

**Erick / participación no disponible.** Reportes filtraba las cabeceras antiguas por `generated_at` y consideraba incompleta toda la selección ante una fecha nula. Las liquidaciones mensuales actuales tienen período económico válido y `generated_at` vacío. Además, el lector administrativo antiguo sólo cubría ordinarias. No era una denegación de RLS ni una ausencia de remuneración.

**Roner / fallo de todo el análisis.** SRV-000023 se canceló el 06/12/2026 a las 18:11:44 UTC sin asignación vigente ni vínculo de cierre. Sus dos asignaciones de Roner habían terminado el 05/12 a las 21:05:51 UTC y el 06/12 a las 10:01:44 UTC. El clasificador interpretaba cero candidatos como atribución necesariamente ambigua y una excepción anulaba también los indicadores económicos independientes. Se acredita una cancelación sin conductor vigente, no se inventa una atribución retrospectiva.

**Caja.** La lista crecía con todas las cuentas y solicitaba titulares mediante el contrato 0083, limitado a 100 identificadores y con pendiente efectivo sólo para conductores. No servía para un total global escalable con custodias administrativas y temporales. Las notas SETPAY repetían en ocasiones la frase generada que ya aparecía como descripción.

## Cambios realizados

- `src/js/cash.js`: dos importes globales, Caja central y Efectivo en custodia, independientes del filtro de movimientos, del buscador y de la página. Listado compacto de cinco custodios, búsqueda exclusivamente por nombre/referencia, paginación RPC, desglose desplegable, estados de error explícitos y descarte de respuestas obsoletas. Se retiran las lecturas anteriores de titulares y saldos de todas las cuentas para este bloque. Se conserva el lector y la trazabilidad de movimientos.
- `src/css/pages.css`: lista acotada y tarjetas responsive; en móvil, custodios y Movimientos preceden a los paneles auxiliares. Se mantiene la distinción entre saldo calculado y conciliación física.
- `src/js/reports.js`: reutiliza `list_settlement_workspace_0112`, incluyendo Pendientes e Historial, ordinarias, complementarias y documentos heredados. Comprueba permisos administrativos, origen REAL, conductor, identidades, recuentos, páginas, duplicados y relación de pagos. La consulta de pagos deduplica las ordinarias padre. Mantiene el acceso de Reportes exclusivo de Superadministración.
- El indicador se denomina **Liquidaciones del período económico**. Cuenta documentos del período, incluidos borradores y documentos archivados; la participación suma importes almacenados de documentos vigentes, excluyendo rechazados/anulados, y admite complementarias negativas. No recalcula remuneraciones. El documento completo se atribuye al inicio de su período económico, sin prorratear rangos parciales. Los pagos confirmados conservan su fecha efectiva en Europe/Madrid.
- Las cancelaciones sin vínculo sólo se consideran no atribuidas cuando todos los intervalos pertinentes están fechados, cerrados y permiten acreditar que ninguno estaba vigente. Las atribuciones ambiguas siguen mostrando indisponibilidad en los indicadores afectados. Los errores reales no se convierten en cero; una consulta vacía satisfactoria sí presenta cero.
- SETPAY elimina sólo la frase estándar repetida correspondiente a su referencia, conserva las notas distintas y mantiene conductor, fecha, referencia, documento, importe y ausencia de entrega física a Caja central. No se modifican observaciones persistidas.

## Justificación y límites del cambio SQL

`supabase/migrations/20270101225245_cash_reports_read_0113.sql` crea únicamente `get_cash_custody_overview_0113(text,integer,integer)`. Es `STABLE`, `SECURITY DEFINER`, con `search_path=pg_catalog`, autorización mediante `require_admin_user` y ámbito mediante `operation_row_visible`. Sólo concede EXECUTE a `authenticated`; Administración y Superadministración pasan el guard, Conductor y sesiones inválidas no.

Reutiliza `calculate_cash_account_balance` para Caja central y custodios no conductores, y `driver_cash_available` más las asignaciones aplicadas de 0109 para conductores. Incluye cuentas de custodia autorizadas administrativas y temporales, también si su estado no es activo; no oculta fondos por ese motivo. Separa monedas y excluye Caja central del agregado de custodia. Totales y página se obtienen en una misma sentencia; el total se calcula antes de buscar/paginar. El máximo backend es cinco filas por página. Reutiliza referencias existentes de conductor/usuario; cuando no existe referencia humana conserva el UUID completo, sin truncarlo ni introducir numeración nueva.

No cambia tablas, políticas RLS, permisos de escritura, propietarios de objetos existentes, reglas económicas, saldos, compensaciones ni automatizaciones. La migración sólo se ejecutó en aislamiento y se revirtió.

## Validación

| Evidencia | Resultado |
|---|---|
| Regresiones afectadas | **78/78** ejecuciones, incluidas Caja, Reportes, casos nuevos y regresiones de usabilidad/liquidaciones compartidas |
| PostgreSQL nativo sin red | **25/25**, con ROLLBACK; permisos, sesión terminada, ausencia de sesión, QA, búsquedas, agregados, páginas, integridad económica y contratos/ACL anteriores |
| Chromium | **20/20** superficies a 390 y 1440 px; interacción real de ratón/teclado en selectores, páginas y módulos; eventos de entrada para fechas/búsqueda |
| Workflow y paquete | **11/11**, filtros sincronizados y ejecución manual preservada |
| Paquete estático | **63 recursos**, sin SQL, simulador, fixtures, credenciales ni herramientas internas |

Las muestras de diciembre reproducen Erick 27 servicios / 580,00 / 184,46 y Roner 24 / 605,00 / 192,49; enero muestra los pagos y no desplaza allí su participación de diciembre. Yoiker muestra cero. Se prueban complementarias con signo, períodos históricos, fechas ausentes, errores, respuestas tardías, cambios de conductor/período, páginas parciales y relaciones de pago incorrectas.

Las consultas nuevas se midieron en la copia aislada: entre **34,68 y 119,20 ms** con hasta 16 custodios; **92,09 ms** con 216 custodios y sólo cinco filas devueltas. Son tiempos de cliente local, incluidos transporte/serialización; no constituyen una medición ni promesa de latencia productiva.

El primer ensayo nativo detectó una fecha de expiración inválida en el fixture de sesión; se corrigió el fixture para probar una sesión terminada mediante el campo existente. El primer ensayo visual no abría el desplegable antes de pulsar el radio de período personalizado; se corrigió la interacción de prueba. No fueron defectos productivos. La interrupción temporal de la revisión automática de permisos no ejecutó la acción; posteriormente se completó por la vía autorizada.

No se repiten las pruebas económicas completas de 0110–0112: sus fuentes siguen pinadas e intactas. Se conserva la evidencia PostgreSQL previa de compatibilidad; las nuevas comprobaciones acreditan que el lector aditivo no modifica las funciones/ACL existentes ni los registros económicos. Los hashes preservados constan en `cash-reports-0113-evidence/preserved-sources.json`. Las superficies visuales afectadas sí se han vuelto a comprobar.

Los resultados y el certificado reutilizable se conservan en `docs/cash-reports-0113-evidence/`. La referencia de catálogo 0112 procede del catálogo esperado del ensayo/restauración de su publicación confirmada; no se presenta como captura nueva de producción. La publicación futura deberá renovar todos los gates temporales del procedimiento común.

## Hashes funcionales SHA-256

| Archivo | SHA-256 |
|---|---|
| `src/js/cash.js` | `93463af88256c0aac7f0544afb1c4bd409e350044d687ec672f277e7147a101b` |
| `src/js/reports.js` | `bcaa9f2628fa8dfe24957f2af047a1298125b534ca8417ba63bff8f1a8d321f5` |
| `src/css/pages.css` | `78f62d02bc5d5724190b856be206048c9b2dd9aacbee117fd137b3047bec3d33` |
| Migración de lectura 0113 | `bf3f77306404a2bb37b636761d795a9619716d9ec5c05f86fc7a2efcbf37037a` |
| Paquete de 63 recursos | `710eb32e531baf521281b20149c21d14aa8d675ad1d21068ca1b81c2eb7c2191` |

El manifiesto local es `docs/cash-reports-0113-publication.json`, `scope: mixed`; queda preparado para el publicador común, sin autorización productiva. Conserva los cambios ajenos preexistentes fuera de su inventario.

## Revisión visual local y limitaciones

```powershell
node scripts/qa/review-settlement-workspace-0112.cjs --open
```

Se reutiliza el único simulador en `http://127.0.0.1:41912/`, con CSP `connect-src 'none'`. Seleccionar **Cierre pagado y compensado (muestra)** y entrar en **Caja** o **Reportes**. En Reportes, Análisis detallado → conductor → Período personalizado, diciembre de 2026 o enero de 2027. **Caja con 13 custodios adicionales** permite revisar páginas y búsquedas con el total global independiente. Administración mantiene Caja y no dispone de Reportes; los perfiles Conductor conservan su navegación existente. Cambiar de módulo/perfil conserva los datos; un cambio explícito de escenario reinicializa la muestra.

Chart.js 4.4.0, la misma versión ya referenciada por el frontend, se sirve desde una copia local en `temp/cash-reports-chart-4.4.0.js` para esta revisión. No se incorpora al paquete público. Si falta esa copia, los gráficos generales muestran su estado de indisponibilidad; los indicadores detallados siguen siendo revisables. PDF/Excel/CSV continúan deshabilitados como antes: no se añade una exportación inexistente ni se atribuye validez a un archivo exportado.

La validación de tamaños se hizo con Chromium de escritorio, no con dispositivos físicos. Falta la revisión visual del propietario y, después de autorización expresa, el procedimiento mixto completo con respaldo/restauración frescos, Auth, permisos, integridad, migración transaccional y verificación pública. Producción y el cierre REAL no se han modificado en esta intervención.
