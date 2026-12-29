# Consolidación del procedimiento de publicación de ELARA Transport

Fecha de cierre: 29 de diciembre de 2026, Europe/Madrid. Alcance exclusivamente local y aislado. Resultado final y referencias de ejecución: véase la sección Validación y el manifiesto de cierre `consolidation-manifest.json`.

## Diagnóstico estructural

El problema recurrente era la proliferación de familias temporales con copias parciales del procedimiento. Las correcciones fiables permanecían en una publicación concreta, mientras otra heredaba un comparador anterior. Había extracción dinámica de código, dependencias de `temp`, parsing textual de ACL y gates que exigían ausencia absoluta de actividad. La intervención manual se repetía para preparar respaldo, restauración, instalador, postlectura y verificación pública.

Se recuperaron las evidencias existentes, especialmente:

- [Comparación de ACL de funciones de 0093](../monthly-settlements-0093-function-acl-comparison-local.md), [ACL de esquemas](../monthly-settlements-0093-schema-acl-comparison-local.md), [sesiones](../monthly-settlements-0093-app-sessions-local.md) y [equivalencia de postlectura](../monthly-settlements-0093-postread-semantic-local.md).
- [Publicación de 0100](../pets-ordinary-0100-publication-report.md): el contexto `search_path` cambiaba la representación del catálogo sin cambiar el contrato almacenado.
- [Diagnóstico de concurrencia de 0109](../settlement-cash-payment-0109-concurrency-diagnosis-report.md), [corrección validada](../settlement-cash-payment-0109-publication-auxiliary-local-report.md) y [publicación completada](../settlement-cash-payment-0109-publication-report.md).

En 0109, la evidencia relaciona un lector PostgREST PID 2898973, solicitando AccessShareLock sobre OID 25922, con el instalador PID 2898945, titular de AccessExclusiveLock. El lector esperaba al DDL propio; no lo bloqueaba. El antiguo gate de array vacío confundía ambas direcciones. Se conserva el clasificador genérico ya validado, sin excepciones para una migración o tabla.

El [inventario estático](inventory.json) registra archivos, hashes, dependencias literales, duplicados y candidatos de archivo. Su alcance abarca `.cjs` de scripts/tests y los auxiliares de primer nivel de temp; no es una búsqueda exhaustiva de dependencias dinámicas, referencias documentales ni subdirectorios históricos protegidos. Las detecciones por patrón son indicadores para revisión, no diagnósticos automáticos de cada archivo.

Recuento final: 69 scripts, 388 archivos de pruebas y 1.362 auxiliares históricos de primer nivel. Hay 736 archivos relacionados por nombre con publicación; 78 coincidencias de parsing textual de ACL, 15 gates de actividad vacía, 220 indicadores de carga dinámica y nueve grupos de duplicados exactos. Se identifican 647 candidatos históricos, de los que 118 tienen dependencias entrantes detectadas. Estas cifras miden el inventario, no pruebas ejecutadas ni archivos eliminables automáticamente.

## Solución implementada y archivos

Entrada única: `scripts/publication.cjs`. Contrato versionado: `elara.publication.v1`. La configuración de una futura publicación se expresa en un manifiesto revisado con SQL, dependencias, referencias, pruebas, paquete y autorización pinados; no necesita otro instalador particular.

Los catorce módulos de `scripts/publication/` separan responsabilidades:

| Módulos | Responsabilidad |
|---|---|
| core, manifest, toolchain, evidence | SQL transaccional, rutas, hashes, contrato y reutilización de evidencias |
| catalog, security, auth-coverage, reads | Catálogo/ACL nativos, RLS, roles, sesiones y lecturas autorizadas/denegadas |
| vault, docker, runtime | DPAPI, respaldo verificable y restauración en PostgreSQL aislado |
| engine | Orden de gates, ensayo, transacción, rollback, acuse y postlectura independiente |
| publish | Árbol Git exclusivo, commit/push controlados y workflow/recursos exactos |
| inventory | Inventario estático y dependencias de auxiliares antiguos |

Se modifican `package.json` y `package-lock.json` para declarar `pg` 8.23.1 como dependencia de desarrollo fijada. En `scripts/qa/publication-preflight-policy.cjs` sólo cambia el import del evaluador Auth hacia su ubicación estable. Se añaden las pruebas en `tests/publication/`, este expediente documental y `AGENTS.md` en la raíz. Los cambios preexistentes ajenos a esta tarea se conservan; no forman parte de esta entrega.

Componentes reutilizados:

- `scripts/qa/publication-concurrency.cjs`: observador/clasificador existente, sin cambiar su política.
- `scripts/qa/publication-preflight-policy.cjs` y `app-sessions-0093.cjs`: auditoría de actividad legítima y cambios sensibles.
- `auth-coverage.cjs`: copia byte a byte del evaluador acreditado `temp/0091-auth-coverage.cjs`.
- `financial-integrity-0067.cjs`: recolección/verificación económica existente. El adaptador común proyecta decimales y fechas como texto exacto en ambos conectores para evitar diferencias de representación.
- `scripts/package-pages.cjs` y `scripts/pages-package.json`: construcción y lista pública existentes.
- Probes de identidad/lectura procedentes de 0099 y protección DPAPI ya utilizada; trasladados a interfaces explícitas, sin cargar módulos ejecutables de temp.

## Controles conservados

La secuencia común comprueba pines y versión, obtiene snapshot y respaldo cifrado, verifica descifrado/hashes, restaura sin red y ensaya rollback y commit. Después renueva preflight, prepara el árbol Git autorizado y ejecuta una sola transacción con controles antes del COMMIT. Exige acuse `COMMIT` y persistencia en otra conexión antes de continuar con Git y recursos públicos.

ACL se comparan como conjuntos nativos, incluyendo grantor, grantee, privilegio y grant option. RLS, miembros/atributos de roles, propietarios, funciones y dependencias permanecen estrictos. `search_path` se fija bajo savepoint y se restaura. Fechas conservan microsegundos; decimales no se comparan mediante redondeos de JavaScript. La huella antigua se calcula sobre columnas originales; cada columna técnica nueva se valida por separado. La nueva fila de ledger se excluye de la huella previa únicamente tras acreditar versión, nombre, sentencia e historia exactos.

Las cinco tablas dinámicas de Auth/sesiones se auditan con la política nativa existente: no se ignoran diferencias. Cambios de credenciales, roles, vínculos, revocaciones, columnas desconocidas o actividad sin trazabilidad siguen bloqueando. Otros cambios de registros requieren reconciliación demostrada; no existe una aceptación genérica de actividad económica por considerarla legítima.

Concurrencia: sólo se admite el lector cuya identidad, consulta completa, función STABLE/IMMUTABLE autorizada, objeto, locks, tiempos y espera directa/exclusiva detrás del DDL propio se acreditan. Una lectura por sí sola no prueba compatibilidad. Escrituras, bloqueadores externos, ciclos, esperas excesivas y evidencias ambiguas ordenan rollback. No se cancelan sesiones ni se aumentan presupuestos.

Antes de COMMIT, un fallo exige rollback confirmado. Un acuse de COMMIT perdido deja estado incierto y detiene la continuación; no se anuncia rollback. Un fallo público después del commit se informa como PUBLICACIÓN PARCIAL. No hay reintento automático de migración ni sobreescritura de intentos anteriores.

## Validación

**148 comprobaciones unitarias y nueve escenarios PostgreSQL aislados: todos satisfactorios, sin pruebas omitidas.** Ejecuci?n final mediante `node tests/publication/validate.cjs`, salida 0. Evidencia: [resultado consolidado](../../temp/publication-regression-Xk2JQQ/result.json), [regresiones unitarias](../../temp/publication-regression-Xk2JQQ/unit.txt) y [nueve casos nativos](../../temp/publication-validation-bxQEbH/result.json). El ensayo satisfactorio verific? los **62 recursos** locales. Todos los contenedores creados por la bater?a fueron eliminados.

La ejecuci?n intermedia `temp/publication-validation-jUZCep/failure.txt` conserva el fallo que distingui? NULL SQL de texto; qued? resuelto con rechazo expl?cito y regresi?n. Las evidencias anteriores se mantienen sin sustituir sus archivos. La ejecuci?n final incluye tanto los par?metros Auth como la representaci?n financiera exacta.

El ensayo utiliza PostgreSQL 17.6.1.165, contenedores desechables con red `none`, sin puertos, datos sintéticos en tmpfs y servidor HTTP exclusivamente loopback. Respaldo DPAPI y restauración son reales sobre esas muestras. Git y workflow se simulan explícitamente; no se hace commit/push ni se consulta GitHub.

Casos de la batería nativa:

| Caso | Resultado exigido |
|---|---|
| Publicación satisfactoria | Respaldo, restauración, ensayo, COMMIT, nueva conexión y los 62 recursos locales coinciden |
| Alteración económica | BLOQUEADO durante el ensayo; sin DDL en la base de origen |
| Función auxiliar eliminada | BLOQUEADO por dependencia ausente |
| Probe supuestamente de lectura que intenta escribir | BLOQUEADO por transacción READ ONLY del ensayo |
| Pérdida del acuse de COMMIT | BLOQUEADO, estado incierto, sin continuar con frontend |
| Cambio de search_path de la migración | APTO LOCAL; contexto del catálogo controlado sin alterar contratos |
| Recurso público incorrecto tras COMMIT | PUBLICACIÓN PARCIAL, commit backend preservado y fallo visible |
| Lector RPC detrás del DDL propio | CONTINUE, commit persistente y lector completado |
| UPDATE incompatible detrás del DDL | ROLLBACK; muestra económica original conservada |

Las regresiones permanentes cubren actividad Auth legítima y metadatos, cambios sensibles negativos, conjuntos ACL equivalentes y cambios reales, fechas/decimales, catálogo/search_path, columnas y filas, dependencias, clasificación de concurrencia, rutas y exclusión pública. También acreditan invalidación transitiva de evidencias, rechazo de evidencias temporales reutilizadas y vinculación exacta entre commit, workflow y recursos.

Durante el cierre se corrigió una limitación del adaptador psql aislado: aceptaba sólo enteros, pero los probes Auth necesitan JSON como texto. Ahora se usa binding nativo de parámetros con escape de argumentos del metacomando, sin interpolarlos en SQL. Se comprueba preservación exacta de comillas, barras, saltos de línea, tabulaciones y configuración JWT bajo savepoint. `NULL` SQL y tipos no soportados se rechazan explícitamente en ese adaptador; la cadena `NULL` se conserva como texto. Un ensayo intermedio detectó precisamente esa distinción y se conserva como evidencia fallida, sin sustituir el resultado final. El conector remoto pg admite sus parámetros nativos.

No se han repetido pruebas funcionales/visuales de 0109 ni ejecutado su SQL histórico: se verifican sus cinco hashes funcionales aprobados. [integrity.json](integrity.json) detalla además la comparación de las 93 migraciones rastreadas con HEAD, distinguiendo bytes idénticos y diferencias exclusivas de finales de línea de checkout. No se ha modificado ninguna migración histórica.

## Antes y después; reducción comprobable

| Antes | Procedimiento consolidado |
|---|---|
| Familias temporales distintas para preparación, respaldo, instalador y cierre | Una entrada CLI y un motor con manifiesto declarativo |
| Correcciones Auth/ACL/contexto/concurrencia dependientes de cada copia | Una implementación activa por responsabilidad y regresiones permanentes |
| Imports y extracción de código de temp | Ninguna dependencia ejecutable de temp en los módulos nuevos |
| Repetición discrecional de pruebas funcionales intactas | Certificados con hashes, recetas, dependencias transitivas y resultados positivos |
| Reintentar un instalador para comprobar CDN/workflow | `verify` sólo relee la publicación; no repite migración ni push |
| Informes independientes sin estado transaccional común | Diario e informe por intento con intención, acuse, persistencia y resultado parcial/incierto |

La reducción acreditada es estructural y comprobada por pruebas: una invocación orquesta el procedimiento; la reutilización no vuelve a ejecutar pruebas certificadas intactas; una modificación invalida sus dependientes; una verificación pública posterior no vuelve a aplicar SQL. No se atribuye un porcentaje de ahorro de créditos o tiempo sin mediciones comparables. Los gates temporales de versión, respaldo/restauración, Auth, economía, concurrencia, COMMIT y despliegue siempre se renuevan.

## Candidatos históricos, sin eliminación

El inventario enumera individualmente los candidatos y sus dependencias entrantes. Entre las familias sustituidas están `temp/0063*`–`temp/0098*` de respaldo/control/rehearsal, `0099deploy-*`, `0108deploy-*`, `0109deploy-*` y `0109resume-*`. La coincidencia del nombre no autoriza borrarlas. Auxiliares con muchas referencias —por ejemplo `0058-install-preflight.cjs`, `0062-controlled.cjs` o `0066r-install.cjs`— necesitan migración de dependencias y preservación de expedientes antes de cualquier retirada. Los duplicados byte a byte también se inventarían; la copia estable Auth se mantiene deliberadamente para romper la dependencia runtime de temp sin borrar el original histórico.

No se ha eliminado ningún auxiliar, prueba histórica, respaldo ni evidencia.

## Procedimiento oficial y límites

[PROCEDURE.md](PROCEDURE.md) es la única guía operativa. `AGENTS.md` obliga a utilizarla en futuras sesiones y exige justificar cualquier excepción. Comando oficial de una publicación futura autorizada:

```powershell
node scripts/publication.cjs run --manifest docs/releases/RELEASE.json --authorization temp/RELEASE-authorization.json --credentials temp/RELEASE-connection.dpapi --output temp/publications/RELEASE-attempt-1
```

`RELEASE` representa los archivos revisados de esa publicación; el comando no se ha ejecutado contra producción. Validación local permanente:

```powershell
node tests/publication/validate.cjs
```

Límites: Windows/DPAPI del mismo usuario; imágenes PostgreSQL disponibles y pinadas; destino pooler Supabase con CA verificada; ledger `schema_migrations`; gramática SQL deliberadamente restringida. Seeds no vacíos, conversiones económicas y plataformas distintas necesitan una extensión común revisada y probada, no un bypass. Las dependencias y cobertura declaradas requieren revisión: un hash no demuestra suficiencia de una prueba.

La ejecución nativa utiliza el perfil sintético aislado. No acredita mediante una ejecución remota el TLS/credenciales productivos, el perfil completo ELARA con sus datos actuales ni commit/push reales. Las políticas Auth y económicas se reutilizan y sus regresiones se conservan; sus comprobaciones vigentes deberán ejecutarse en una publicación futura autorizada. El resultado local no autoriza producción ni sustituye esa comprobación.

HEAD de referencia conservado: `894843b35c7e0aa51801ecae39c4d70d653369cf`. Conexiones y escrituras productivas: **cero**. Operaciones económicas reales de prueba: **cero**. Commit, push, despliegue, activación de Cron/automatizaciones y cambios del slider: **ninguno**.
