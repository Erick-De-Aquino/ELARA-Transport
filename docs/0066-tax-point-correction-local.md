# 0066 — Corrección local del devengo fiscal

## Alcance y estado

Corrección de la migración 0066 todavía no instalada y de su interfaz. No hay conexiones a producción, escrituras remotas, commit, push ni despliegue durante esta intervención. No se modifican servicios reales, cobros, cajas, liquidaciones, roles o Auth. El preflight, respaldo fresco restaurable e instalación siguen pendientes.

## Fechas disponibles y fiabilidad

| Dato | Contrato existente | Interpretación |
|---|---|---|
| Programación | `services.scheduled_start_at`, `service_locations.scheduled_at` | Planificación; no prueba de ejecución. |
| Registro | `services.created_at` | Alta administrativa; puede ser posterior a la prestación. |
| Inicio operativo | `service_driver_progress.started_at` | Acción registrada por la RPC del conductor. |
| Fin operativo | `service_driver_progress.finished_at` | La RPC 0024 utiliza su reloj de registro (`v_changed_at`), no recibe una fecha efectiva acreditada. |
| Cierre | `service_closures.closed_at`, eventos e historial | Registran la transición operativa; no garantizan la fecha efectiva en registros tardíos. |
| Finalización del precio | `service_financials.finalized_at` | Acto administrativo, separado del devengo. |
| Cobros | `service_payments`, estado, fecha e importe | Se conservan los contratos existentes. La finalización ordinaria no admite pagos completados ni revertidos. |

No se identifica un campo existente que acredite por sí mismo la fecha efectiva de prestación para todos los casos, especialmente cuando se registró otro día. Por ello no se hace una selección automática basada en esas fechas. El contexto fiscal presenta programación, registro, inicio, fin y cierre como observaciones; exige confirmación documental independiente incluso cuando las fechas coinciden. El análisis se hizo sobre contratos SQL y fixtures locales; no constituye una inspección de datos de producción.

## Solución mínima

`admin_review_service_tax_point(request_key, service_id, tax_point_at, reason, evidence, ordinary_no_advance, expected_review_id)` exige Superadministrador, ámbito REAL, servicio completado, precio draft, fecha finita no futura, motivo y referencia documental de al menos diez caracteres y confirmación explícita de transporte ordinario sin anticipos, cobros externos ni régimen especial. Esta confirmación es una declaración administrativa auditada; el software no autentica por sí mismo los documentos externos. No se preselecciona la fecha programada ni se inventa una fecha para servicios antiguos.

Cada revisión se conserva en una tabla privada con RLS y sin accesos directos API, con autor, fecha de registro, motivo, evidencia y tratamiento. Las correcciones son nuevas revisiones, con control de concurrencia; no se actualizan ni eliminan las anteriores. La RPC es idempotente y auditoría, revisión y recibo son atómicos. Los anticipos y situaciones especiales necesitan determinar primero su tratamiento fiscal fuera de este flujo; no se implementa una distribución ficticia entre varios devengos.

`admin_finalize_service_total` conserva el total inclusivo y añade `review_id` al contrato no instalado. Bloquea configuración, servicio y fila financiera en ese orden, exige la revisión actual y obtiene el porcentaje cuyo `effective_from` sea el más reciente anterior o igual a `review.tax_point_at`. Falta de revisión, falta de cobertura o cambios desde la previsualización impiden finalizar. No usa el reloj administrativo para elegir IVA. Las comprobaciones de pagos se repiten al confirmar. Una política que entra en vigor después del devengo no invalida el porcentaje aplicable a esa prestación.

El precio definitivo guarda `tax_point_at`, `tax_review_id`, `tax_policy_id`, porcentaje, base y cuota. El guard y su trigger protegen también las columnas nuevas: se amplía explícitamente la lista `UPDATE OF`, pues cambiar solo una columna nueva no activaba el trigger anterior. Los snapshots definitivos y las tablas de políticas/revisiones son inmutables. La instalación no atribuye fechas de devengo a históricos ni recalcula ningún precio.

## Historial fiscal

El 10 % inicial conserva su vigencia desde la instalación; no se proyecta hacia atrás. `finance.default_tax_rate` queda intacto. Los cambios prospectivos siguen siendo exclusivos de Superadministrador, auditados e idempotentes, y posteriores a las versiones ya programadas.

Si un devengo anterior carece de cobertura, queda bloqueado. `admin_register_service_tax_history(request_key, rate, effective_from, reason, evidence)` permite documentar únicamente un periodo anterior al primero ya configurado, con fundamento y evidencia explícitos, sin reescribir intervalos existentes ni snapshots definitivos. Para varios periodos se registra primero el más reciente y luego los anteriores. La interfaz incluye esta operación separada y explica sus límites. Una corrección dentro de intervalos existentes requiere una intervención fiscal específica; esta RPC no la permite.

## Aritmética y contratos conservados

`base = round(total / (1 + rate / 100), 2)`; `cuota = total - base`. Se mantienen `numeric` en PostgreSQL, enteros decimales en frontend, total exacto, precio acordado opcional y borrador editable. Guardar borrador no exige resolver aún el devengo. Finalizar precio no registra cobros, movimientos, CxC ni liquidaciones. Permanecen las firmas y definiciones antiguas de 0050 y `finalize_service_pricing`; la interfaz nueva usa el contrato inclusivo corregido.

La referencia normativa del diseño es la Ley 37/1992, [artículo 75](https://www.boe.es/buscar/act.php?id=BOE-A-1992-28740#a75) (devengo de prestaciones y anticipos) y [artículo 90.2](https://www.boe.es/buscar/act.php?id=BOE-A-1992-28740#a90) (tipo vigente al devengo). La clasificación concreta, sus excepciones y el fundamento de cada porcentaje deben acreditarse; el 10 % inicial no es una declaración de aplicabilidad universal.

## Reversión y publicación

Antes de COMMIT: ROLLBACK. Después de uso real: preservar snapshots, revisiones, recibos e historial; detener nuevas finalizaciones y preparar corrección hacia adelante. No restaurar automáticamente el CHECK exclusivo ni eliminar metadatos de precios inclusivos. El cambio de firma del contrato nuevo exige publicar backend antes de frontend. El paquete corregido necesita un nuevo preflight y respaldo; los resultados previos al cambio no autorizan omitirlos.

## Verificación del paquete corregido — 4 de diciembre de 2026

- Migración: `20261204154059_0066_service_total_pricing.sql`, versión `20261204154059`.
- SHA-256 corregido: `6bb30b5a64aa39d1d07e72f9773100e16e321fbf1216e786af4435f974edfc0f`. Sustituye el hash anterior `cd3ab4d6…`.
- Regeneración desde fixture 0065 y comparación exacta del SQL por el harness: correctas. También se fija el digest de la definición del trigger de protección antes de reemplazarlo.
- Pruebas específicas: 24 PASS / 0 FAIL, 12 escenarios SQL en PGlite y 12 de interfaz. Incluyen registro tardío, distintos porcentajes entre prestación y cierre, cambio de política posterior al devengo, límite exacto de vigencia con zona horaria, falta de cobertura, revisión ausente, permisos Superadministrador/Administrativo/Conductor, rollback de auditoría, revisiones obsoletas, historial inmutable, total exacto, idempotencia, RLS, QA/REAL y contratos 0050. Las 18.000 combinaciones de aritmética inclusiva siguen incluidas en la prueba de interfaz.
- Suite global completa: 1024 PASS / 0 FAIL / 0 omitidas. La prueba adicional del límite exacto con zona horaria se añadió cuando la suite global ya había cargado su archivo; pasó después en la ejecución específica de 24 casos. Total de casos distintos consolidados: 1025. No se atribuye esa prueba adicional a la ejecución global anterior.
- Chromium local: 390, 640, 768, 1024 y 1440 px, altura 520 px; sin desbordamiento horizontal, formulario con scroll, acciones alcanzables, Tab/Shift+Tab, Escape y foco restaurado. Captura de 390 px inspeccionada visualmente.
- `git diff --check` y comprobación sintáctica de los módulos cambiados: correctos. Los diez archivos ajenos se conservaron sin editar.
- Paquete local: `dist/0066-tax-point-review`, 58 recursos; SHA-256 del manifiesto de fuentes `69dd81b292fd1c0fa4c0f102d888a9fec96779fb1a8ddfe15d4c5200094304eb`. HEAD de referencia `3e9b6e572d9beb38331a7370d8ec55c0db803f4b`; el paquete contiene cambios locales y no representa un nuevo commit publicado.
- PostgreSQL nativo, primer intento (superado por la validación siguiente): `127.0.0.1:54436` devolvió `ECONNREFUSED` sin servidor activo. La recuperación y ejecución nativa de la versión corregida se completaron según el apartado siguiente.

Evidencias locales ignoradas por Git: `temp/0066-tax-point-targeted.log`, `temp/0066-tax-point-global.log`, `temp/0066-tax-point-native.log`. No contienen consultas ni datos de producción. No se ha ejecutado COMMIT/ROLLBACK de producción porque no se abrió una transacción remota.

## Validación PostgreSQL nativa completada — 4 de diciembre de 2026

**Dictamen: APTO PARA SOLICITAR INSTALACIÓN.** Este dictamen completa la validación local; no sustituye el preflight ni el respaldo fresco de producción y no instala 0066 automáticamente.

### Causa y recuperación

El runner esperaba PostgreSQL en `127.0.0.1:54436`, con la contraseña fija de pruebas del propio archivo y una base aleatoria `elara_0066_<uuid>`. Docker Engine estaba detenido, no había listener en ese puerto y no existía ya un contenedor auxiliar 0066. Los resultados nativos antiguos correspondían a PostgreSQL 17.12 y a la versión anterior del SQL; no se reutilizaron como validación de la corrección.

Al recuperar Docker Desktop se comprobó además que Windows/Hyper-V reserva actualmente `54357–54456`, incluido `54436`. El intento de publicar ese puerto falló por permisos de enlace de socket; `netsh interface ipv4 show excludedportrange protocol=tcp` confirmó la reserva. Se cambió únicamente el puerto fijo del runner a `15436`. No se alteró SQL, generador, frontend ni contratos funcionales.

El primer contenedor recuperado usó una red Docker `internal`; PostgreSQL respondía dentro del contenedor, pero Docker Desktop dejó `NetworkSettings.Ports[5432/tcp]` vacío y no publicó la conexión al host. Se reemplazó exclusivamente ese contenedor desechable por otro en la red bridge habitual, con publicación limitada a `127.0.0.1:15436`. La red bridge no se presenta como aislamiento de salida: la separación respecto a producción la proporcionan el endpoint fijo loopback, las credenciales sintéticas, la base nueva, los datos de fixtures y la ausencia de clientes o credenciales remotas en el ensayo. No se contactó Supabase.

Docker Desktop necesitó ejecución fuera del sandbox para acceder a su configuración y logs locales; las operaciones autorizadas fueron exclusivamente de recuperación e inspección de Docker y ensayo local. No se modificaron las reservas de Windows ni se arrancó el stack Supabase local existente.

### Entorno y base verificados

- Contenedor: `elara_0066_native_tax_point`, imagen local `postgres:17-alpine`, sin descarga (`--pull=never`).
- ID de imagen: `sha256:f9cf3e1f0066f0eb0c48707d864f0ac5941e9ff454a072077d97a4d278d07d73`.
- Motor real: PostgreSQL **17.12**, Linux x86_64, Alpine/musl. Comprobado mediante `SELECT version()` y por el runner.
- Puerto efectivo: exclusivamente `127.0.0.1:15436 → 5432/tcp`. Almacenamiento `tmpfs` en `/var/lib/postgresql/data`, sin respaldo ni volumen de producción.
- Antes del ensayo solo existían `postgres`, `template0` y `template1`. El runner creó una base nueva aleatoria y reconstruyó la cadena de fixtures hasta 0065; los harnesses 0063/0064/0065 verifican conservación de datos, definiciones y metadatos. No se usó el estado de una base persistente ni un historial remoto de migraciones.
- `service-pricing-0066-harness.setup()` comparó el SQL de 0066 byte a byte con el generado contra esa base nativa 0065 antes de aplicarlo. La comparación y los guards de dependencias fueron satisfactorios: la versión corregida es reproducible también contra PostgreSQL nativo.

### Resultado: 18 escenarios PASS / 0 FAIL

Los doce escenarios semánticos del harness se ejecutaron íntegramente en PostgreSQL real, cada uno dentro de una transacción revertida:

1. Instantes con zona horaria y límite exacto de entrada en vigor.
2. Prestación anterior al registro/cierre administrativo, porcentaje histórico distinto, revisión documentada y snapshot congelado.
3. Falta de fecha fiable o cobertura histórica: bloqueo, sin usar programación ni reloj actual como sustitutos.
4. Revisión exclusiva de Superadministrador, denegación a Administrativo/Conductor, evidencia obligatoria, rechazo de casos especiales, revisión obsoleta y rollback de auditoría.
5. Instalación que conserva datos previos, funciones ajenas, ACL y RLS.
6. Totales inclusivos exactos, céntimos difíciles, cero y recalculación posterior.
7. Precio acordado opcional, borradores, repetición idempotente y conflictos de edición sin efectos financieros.
8. Historial fiscal, vigencias futuras y rechazo de cotización obsoleta.
9. Precio de servicio completado y cierre 0050 parcial, total e impagado.
10. Permisos, estados prohibidos, QA/REAL, acceso directo y compatibilidad antigua.
11. Fallo de auditoría al crear: rollback completo, sin servicio ni recibo oculto.
12. Snapshot definitivo inmutable y finalización completamente atómica ante fallo de auditoría.

Además, cinco carreras reales usaron conexiones y transacciones independientes, verificando el bloqueo con `pg_blocking_pids` antes de liberar la primera transacción:

13. Alta concurrente con la misma clave: un único resultado idempotente.
14. Finalización concurrente con la misma clave: un único resultado idempotente.
15. Dos finalizaciones distintas del mismo servicio: la segunda se rechaza (`23514`).
16. Cambio de porcentaje posterior al devengo concurrente con finalización: se conserva el 10 % correspondiente a la prestación, aunque el vigente administrativo pase al 21 %.
17. Nueva revisión concurrente con una confirmación obsoleta: rechazo `40001`, precio todavía draft.

18. Guard de aislamiento: rechazo `0A000` tanto en REPEATABLE READ como en SERIALIZABLE, preservando el contrato READ COMMITTED.

El proceso terminó con código real **0** y resumen `{"pass":true,"native_cases":18,"production_connections":0,"version":"17.12"}`. La ausencia de efectos financieros inesperados está comprobada por las comparaciones de tablas del harness, incluidas las carreras. Las modificaciones financieras de los escenarios 0050 ocurrieron exclusivamente en fixtures locales y se revirtieron.

### Integridad y estado final

- No se detectaron defectos funcionales. Única corrección de infraestructura: puerto del runner y comentario explicativo en `tests/service-pricing-0066.local.cjs`.
- SQL definitivo sin cambios: **SHA-256 `6bb30b5a64aa39d1d07e72f9773100e16e321fbf1216e786af4435f974edfc0f`**, versión `20261204154059`.
- `git diff --check` y `node --check tests/service-pricing-0066.local.cjs`: satisfactorios.
- Los diez archivos ajenos se compararon mediante SHA-256 antes y después; todos permanecen idénticos. También se conservaron los demás archivos funcionales y las migraciones locales.
- El runner eliminó su base aleatoria al finalizar. La comprobación posterior encontró cero bases `elara_0066_%` y solo las tres bases iniciales. El contenedor queda activo, limpio y disponible en loopback para repetir el ensayo; su `tmpfs` se descarta al detenerlo y `--rm` elimina el contenedor. Docker Desktop queda operativo.
- No hubo conexiones a producción, migraciones remotas, cambios en servicios reales, commit, push ni deploy.

Evidencias adicionales ignoradas por Git: `temp/0066-tax-point-native-recovered.log`, `temp/0066-native-before.json`, `temp/0066-native-unrelated-integrity.json` y `temp/0066-native-validation-safe.json`.

### Repetición local

Con el contenedor activo, ejecutar `node tests/service-pricing-0066.local.cjs` desde la raíz. El runner usa únicamente `127.0.0.1:15436` y el módulo `pg` local de `temp/operation-scope-runtime/node_modules`; no acepta URLs remotas ni variables de conexión de producción.

Si el contenedor ya se detuvo, con Docker Desktop operativo y la misma imagen local disponible:

```powershell
docker run -d --rm --pull=never --name elara_0066_native_tax_point --network bridge -p 127.0.0.1:15436:5432 --mount type=tmpfs,destination=/var/lib/postgresql/data -e POSTGRES_PASSWORD=isolated-0066-only postgres:17-alpine
docker exec elara_0066_native_tax_point pg_isready -U postgres
node tests/service-pricing-0066.local.cjs
```

La contraseña mostrada es la credencial sintética fija del runner local, no una credencial de producción. Esperar que `pg_isready` confirme disponibilidad antes de ejecutar el ensayo; no reutilizar ni reiniciar contenedores ajenos.
