# Procedimiento oficial de publicación — ELARA v1

## Transporte del archivo de restauración

Runtime restaura desde un archivo completo en el tmpfs de su propio contenedor
aislado, sin red ni puertos. `stageArchive` exige formato PGDMP y comprueba su
SHA-256 antes de ejecutar `pg_restore --list` y la restauración desde ese archivo.
No se envía el dump por stdin a `pg_restore --list`: este puede terminar después
de leer el índice sin consumir el archivo entero y provocar EOF en el transporte
Windows aunque su código de salida sea cero. Los errores de transporte siguen
siendo bloqueantes; no se ignoran ni se amplían tiempos de espera. El contenedor
propio y su tmpfs se eliminan al terminar. El diagnóstico de Docker conserva
estado, código, duración y stderr en la evidencia cifrada del intento; no incluye
stdin, credenciales ni argumentos. Regresiones: `docker-errors.test.cjs` y
`archive-transport.local.cjs`, dentro de `tests/publication`.

## Rendimiento, tiempos y atomicidad

El circuito backend/mixto genera `performance.json` en cada intento. Registra
tiempos de gates, consultas identificadas por hash, spans anidados y duración
cliente de las transacciones. No conserva SQL, parámetros, identidades ni
resultados. Los spans anidados se solapan y no deben sumarse. El tiempo de
consulta incluye servidor, transporte, serialización y decodificación: no se
presenta como tiempo puro de PostgreSQL ni como tiempo de bloqueo.

La duración nativa previa al COMMIT se conserva en `transaction_timing`.
Además del clasificador, una última lectura comprueba PID, transacción y
presupuesto después de verificar artefactos/toolchain. El límite instalador
sigue en 30.000 ms, por sentencia en 8.000 ms y por espera en 3.000 ms.
`idle_in_transaction_session_timeout` limita inactividad, no sustituye el
presupuesto total comprobado expresamente. La marca previa al DDL sólo permite
calcular una cota superior de retención de sus bloqueos; no acredita el instante
exacto de adquisición/liberación ni la ausencia de esperas entre muestras.

El respaldo/exportación READ ONLY puede durar más que la transacción
instaladora. El cifrado y su verificación DPAPI se ejecutan mediante
`async-vault.cjs`, que usa la implementación existente en un worker y mantiene
libre el coordinador para el heartbeat de la instantánea. El heartbeat continúa
hasta terminar también el cifrado/verificación de la referencia y se drena antes
del ROLLBACK. No se amplía el límite de inactividad para compensar trabajo local.

Las capturas de catálogo siguen usando todas las consultas y la normalización
originales. Sólo los resultados normalizados por el capturador común y
congelados recursivamente pueden compararse directamente en formato canónico,
evitando normalizarlos de nuevo. Una referencia externa usa siempre el
comparador original. No se reutilizan entre fases resultados de Auth, economía,
RLS, datos, ledger ni actividad concurrente. Las lecturas por perfil agrupan SET
y limpieza de savepoints, preservan el contexto nativo y materializan una sola
vez la muestra de servicios dentro de la misma sentencia.

Permanecen dentro de la transacción las comprobaciones de catálogo, datos,
economía, Auth, permisos/RLS, probes, ledger y concurrencia necesarias antes
del COMMIT. Preparación Git, respaldo, restauración y cifrado permanecen fuera
del instalador. Una mejora auxiliar exige regresión de equivalencia y ensayo
integral representativo; una medición rápida aislada no habilita producción.

Única entrada: **node scripts/publication.cjs**. Implementación estable en
scripts/publication; estado y contrato `elara.publication.v1`. Este procedimiento
sustituye operativamente las familias temporales de publicación, sin borrar ni
reescribir sus evidencias. Los archivos históricos no deben ejecutarse como
vía alternativa.

## Comando de publicación futura

Las nuevas declaraciones incluyen `scope: frontend`, `backend` o `mixed`.
Los manifiestos anteriores sin scope conservan el circuito mixto completo.
`frontend` publica únicamente el paquete estático y los auxiliares internos
autorizados: no instancia Runtime SQL, no acepta credenciales ni campos de
migración, Auth, respaldo o probes SQL. Usa una prueba de compatibilidad
pinada (`compatibility`) con proyecto, versión, evidencia de publicación
confirmada, fuentes backend y pruebas aisladas válidas. Comprueba también que
el backend del árbol Git base sigue siendo el publicado. Esta acreditación
no equivale a consultar de nuevo la base de datos productiva.

```powershell
node scripts/publication.cjs run --manifest docs/releases/FRONTEND.json --authorization temp/FRONTEND-authorization.json --output temp/publications/FRONTEND-attempt-1
```

Las acciones exactas de autorización frontend son `[commit,push,deploy]`.
Backend conserva respaldo cifrado, restauración, seguridad, concurrencia,
transacción, COMMIT y lectura posterior, con acciones
`[backup,migrate,commit,push]`; no declara package/deployment ni publica Pages.
Mixto conserva `[backup,migrate,commit,push,deploy]` y la secuencia completa.
Una publicación frontend comprueba en tiempo de ejecución la igualdad exacta
entre las entradas del paquete y los filtros del workflow. Los cambios de
dependencias de construcción o configuración del workflow requieren ampliar
explícitamente su política y regresiones; no se aceptan como simples cambios
internos. Los simuladores, pruebas y documentación siguen fuera del paquete.

El resultado frontend registra `committed:false` para la transacción SQL
inexistente y `git.commit` para el commit Git. Un workflow todavía pendiente
deja PUBLICACIÓN PARCIAL; continuar únicamente con `verify`, que es de lectura,
sin repetir commit, push ni ninguna operación SQL. Las comprobaciones SQL y
requisitos de respaldo de las secciones siguientes sólo aplican a backend/mixto.

```powershell
node scripts/publication.cjs run --manifest docs/releases/RELEASE.json --authorization temp/RELEASE-authorization.json --credentials temp/RELEASE-connection.dpapi --output temp/publications/RELEASE-attempt-1
```

Sólo después de autorización explícita del usuario. La autorización registra
`format:1`, `release_id`, `manifest_sha256`, `project`, `scope:production-publication`,
`authorized:true`, hora y referencia de la orden, y las acciones exactas
`[backup,migrate,commit,push,deploy]` para alcance mixto (las variantes se indican
arriba). Caduca a la hora. No la genera el programa
ni sustituye la orden del usuario. El directorio de intento debe ser nuevo.
Las credenciales se suministran como JSON protegido con DPAPI CurrentUser;
no se imprimen ni se incluyen en manifiestos, argumentos, Git o paquetes.

Preparación sin conexión: `node scripts/publication.cjs plan --manifest FILE`.
Ensayo local completo y regresiones permanentes:

```powershell
node tests/publication/validate.cjs
```

Auditoría integral de respaldo/restauración, sin migración, Git ni despliegue:

```powershell
node scripts/publication.cjs restore-check --manifest FILE --authorization AUTH.json --credentials CONNECTION.dpapi --output temp/publications/NEW-RESTORE-AUDIT
```

La autorización específica usa `scope: backup-restore-security`, `authorized:true`,
proyecto y SHA-256 exactos del manifiesto, `toolchain_sha256`, fecha menor de una
hora, referencia a la orden explícita y `actions:[backup,restore]`. Esta entrada
no reutiliza una autorización de publicación caducada. No acepta una referencia
defectuosa como excepción: sólo produce un catálogo de referencia nuevo después
de demostrar equivalencia de la copia con la instantánea productiva leída.
No ejecuta el SQL de la migración ni permite commit/push/deploy. La ejecución
productiva posterior conserva todos sus gates y un respaldo fresco propio.

## Disparadores de GitHub Pages

El push a `main` publica únicamente cuando cambia una de las entradas públicas
exactas de `scripts/pages-package.json`, el propio manifiesto o
`scripts/package-pages.cjs`. El empaquetador usa módulos nativos de Node y no
ejecuta npm: `package.json` y el lockfile son dependencias de desarrollo, no
entradas de este build. Documentación, pruebas, simuladores y auxiliares quedan
fuera de los filtros y del paquete.

Al modificar la lista pública, sincronizar sus rutas `src/...` en
`.github/workflows/pages.yml` y ejecutar:

```powershell
node --test tests/pages-workflow-triggers.test.cjs
```

Los cambios exclusivos del workflow tampoco publican automáticamente. Si se
necesita desplegar tras cambiar su configuración, usar `workflow_dispatch`
en `main` con `confirm_deploy=true`, dentro de una autorización de publicación.
El job conserva el entorno `github-pages`, sus restricciones, permisos y
concurrencia. Antes de cambiar filtros, comprobar de nuevo los checks exigidos
y reglas del repositorio: un workflow filtrado no debe ser un check obligatorio
que quede pendiente. Si se añaden dependencias reales al build, ampliar los
filtros y las regresiones, sin sustituir la lista por una exclusión genérica.

## Manifiesto y preparación

El manifiesto es una declaración revisable, no un auxiliar JavaScript por
migración. El perfil productivo es `elara`; `isolated-fixture` está restringido
a contenedores sin red y nunca habilita un destino remoto. Campos:

| Campo | Obligación |
|---|---|
| format / id / profile | `elara.publication.v1`, identificador único, perfil |
| target | Proyecto, host pooler Supabase, puerto 5432, usuario postgres.PROJECT, base postgres, CA con file/sha256 |
| baseline | Versión de migración efectiva y catálogo de referencia con file/sha256 |
| migration | file, sha256, versión temporal de 14 dígitos, name; posterior a baseline |
| artifacts | Lista exacta file/sha256 autorizada para commit; incluye el SQL |
| dependencies | Pines de dependencias adicionales necesarias de la publicación |
| toolchain_sha256 | Digest de módulos comunes, empaquetador/configuración, Node, pg y lockfile |
| limits | lock_ms ≤3000, statement_ms ≤8000, transaction_ms ≤30000; nunca se amplían automáticamente |
| backup | Imagen PostgreSQL de restauración y herramientas pg_dump, sus image_id de contenido, max_age_ms ≤21600000 |
| package | output dentro de dist, sha256 del conjunto de fuentes públicas, resources esperado |
| auth | Archivo de configuración Auth oficial vigente, con file/sha256; proyecto, fuente y observación <1 hora |
| requiredFunctions | Firmas schema.función(tipos) que deben existir antes y después; se comprueban sin invocarlas |
| checks | SQL de lectura pinado por file/sha256, id, phase before/after/both y resultado esperado exacto |
| appendedColumns | Únicas columnas técnicas añadidas a tablas existentes: table schema.table, column, value constante esperado en registros anteriores |
| newTables | Únicas tablas nuevas; deben quedar vacías. Seeds o conversiones de datos requieren ampliar justificadamente la política común con pruebas |
| evidence | Recetas/certificados de pruebas; cada cambio funcional queda cubierto por sus inputs. Incluye cobertura authorization |
| git | base_commit y mensaje; main local/remoto deben coincidir y el índice ordinario estar vacío |
| deployment | base_url HTTPS, workflow_api GitHub y workflow_path del workflow autorizado |

El catálogo de referencia se obtiene de una restauración local acreditada de
la versión inicial mediante `snapshot --container NAME --output FILE`. El
contenedor debe llamarse elara_publication_* y tener network none. Se compara
otra vez con la versión real al ejecutar: no se confía en un nombre de versión
sin contratos y ledger. El digest del toolchain se obtiene con
`require('./scripts/publication/toolchain.cjs').digest(process.cwd())` desde Node
y forma parte de lo aprobado; un cambio posterior detiene la publicación.

Los probes se ensayan primero sobre el esquema restaurado y, después de su
COMMIT aislado, dentro de READ ONLY. Un SELECT que intente escribir falla;
no basta su prefijo para considerarlo seguro. En producción, el probe de
invariantes técnicas se declara como `technical_invariants`, fase both, y debe
acreditar que Cron/coordinador/límite tardío u otras activaciones restringidas
mantienen exactamente su configuración autorizada. Las pruebas funcionales
con operaciones económicas se ejecutan sólo con fixtures aislados, nunca
como probes productivos.

## Secuencia y detenciones

1. Verificar pines, dependencias, catálogo base, SQL y paquete. Construir una
   salida nueva si no existe; verificar su lista cerrada, referencias y hashes.
2. Leer versión efectiva, ledger completo, catálogo, inventario de tablas,
   columnas, datos, Auth y economía. Exportar una instantánea coherente para
   pg_dump en una transacción de respaldo REPEATABLE READ READ ONLY. Esa
   transacción no invoca RPC de autorización; sus lecturas se renuevan luego
   en READ COMMITTED.
3. Respaldo actualizado con TLS verify-full, dump PGDMP y roles; cifrar mediante
   DPAPI, verificar descifrado/hashes. Mantener viva la instantánea sin cambiar
   límites. Restaurar en PostgreSQL desechable network none, sin TCP/puertos,
   con roles sin contraseñas reutilizables. Comparar todas las tablas y ledger.
   El respaldo incluye obligatoriamente `security-capsule.json.dpapi`, capturado
   en la misma transacción/instantánea exportada del dump. Conserva catálogo,
   propietarios, extensiones/versiones/dependencias/miembros, ACL nativas actuales
   e iniciales, roles/membresías, permisos por rol/objeto y columnas con ACL,
   permisos de base de datos y referencias a componentes gestionados. Su hash y
   descifrado se verifican igual que los del dump. Un respaldo histórico sin
   cápsula no se presume completo para reconstruir seguridad.
   La copia se inicializa con el propietario capturado de plpgsql y un rol
   superusuario de restauración ya existente en la referencia. Las extensiones
   se precrean en orden de dependencia con su versión/propietario exactos, usando
   CREATE EXTENSION y SET ROLE. Cuando la creación exige superusuario, sólo en
   ese bootstrap aislado se aplica ALTER ROLE y se restaura inmediatamente el
   atributo original. La igualdad final de todos los roles es obligatoria.
   El índice pg_restore conserva el resto del archivo; sólo marca las entradas
   de extensión/esquema ya reproducidas. No se suprimen objetos del comparador.
   Tras restaurar, ALTER OWNER, GRANT y REVOKE soportados reproducen exclusivamente
   los metadatos de la cápsula en la copia, incluidos grantor y grant option.
   Nunca se escribe directamente pg_catalog ni se ejecuta esta reparación sobre
   una conexión productiva. La API sólo la usa Runtime.restore tras crear su
   propio contenedor network none.
   Una comparación integral acumula todas las discrepancias de catálogo,
   versiones, miembros, propietarios, grants, roles, RLS, SECURITY DEFINER,
   defaults y permisos efectivos antes de permitir el ensayo de la migración.
   Tanto pérdidas como ampliaciones de privilegios bloquean. No se acepta una
   lectura como segura por su prefijo ni una ACL como equivalente por su texto.
   pg_init_privs no tiene una API SQL de escritura/restauración independiente:
   se conserva íntegro como procedencia. Una diferencia de ese historial o de
   ACL NULL frente a su default explícito sólo es representacional si TODO el
   catálogo actual, propietarios, grantors, grant options, miembros/versiones,
   roles y permisos efectivos coinciden exactamente. Se registra por objeto,
   nunca se oculta. La cápsula vuelve autosuficiente el próximo respaldo aunque
   pg_dump omita grants iniciales del proveedor. No afirma igualdad física de
   catálogos internos ni replica el plano de control de Supabase.
   La captura de permisos efectivos usa `effective-privileges.cjs`: materializa
   el inventario por lote, calcula USAGE por esquema/rol y devuelve
   vectores booleanos nativos para cada privilegio y WITH GRANT OPTION. La
   reconstrucción del mismo contrato JSON se hace en memoria, evitando miles
   de agregaciones correlacionadas. Cada consulta cubre un rol y hasta 2.048
   objetos ordenados por classid/OID; recorre todos los roles y todas las páginas,
   sin truncamiento ni reintentos. La captura exige READ ONLY y una instantánea
   REPEATABLE READ o SERIALIZABLE; el respaldo ya usa REPEATABLE READ y la
   restauración aislada usa ahora el mismo aislamiento para su captura.
   Se exige el producto completo objetos ×
   roles, sin duplicados, objetos/roles desconocidos ni vectores incompletos.
   No se deducen privilegios de ACL ni se exceptúan superusuarios. Catálogo,
   columnas con ACL, RLS, membresías y propietarios conservan sus controles.
   Los límites siguen intactos. Las regresiones contrastan todas las filas
   contra el SQL nativo anterior; el arnés aislado de medición es
   `tests/publication/security-capture.local.cjs`, nunca una ruta productiva.
   Claves JWT/API, SMTP, OAuth, servicios externos y configuración del proveedor
   se verifican por sus controles específicos, no se inventan en la copia. Si
   Vault contiene secretos, el adaptador lógico se detiene con
   MANAGED_VAULT_KEY_VERIFICATION_REQUIRED: falta acreditar la clave raíz y su
   funcionamiento mediante un mecanismo soportado. Evaluar restauración física
   a proyecto aislado de Supabase y soporte oficial; no extraer claves desde
   archivos del servidor, desactivar RLS o sustituir secretos por fixtures.
4. Capturar mediante PostgreSQL la identidad efectiva del instalador
   (`current_user`, `session_user`, `role`) junto a la referencia fresca.
   En la conexión propia de la copia aislada, reproducir esa identidad con
   `SET SESSION AUTHORIZATION` y `SET ROLE` soportados, verificar coincidencia
   exacta y después ensayar. El superusuario del bootstrap de restauración no
   es necesariamente el instalador productivo: usarlo para DDL nuevo altera
   propietarios, grantors y privilegios predeterminados del catálogo esperado.
   Esta reproducción sólo ocurre en la copia creada por Runtime.restore,
   nunca en la conexión productiva. No normaliza ni reescribe propietarios,
   ACL o roles para satisfacer una comparación; el comparador sigue siendo
   exacto y los cambios de permisos siguen bloqueando. Regresiones:
   `tests/publication/execution-context.test.cjs` y
   `tests/publication/execution-context.local.cjs` (sólo copia sin red).
   Ensayar el mismo cuerpo SQL, catálogo y conservación; confirmar rollback
   exacto. Aplicar sólo en la copia y comprobar probes READ ONLY, dependencias
   y persistencia. El catálogo esperado deriva de esa copia, no de relajar
   comparadores por migración. Eliminar únicamente el contenedor propio.
5. Renovar preflight de seguridad/actividad/economía y clasificador antes del
   DDL. Preparar árbol Git con índice separado: todos sus recursos públicos
   deben coincidir con el paquete; sólo pueden cambiar artifacts autorizados.
6. Una transacción productiva READ COMMITTED READ WRITE: controles iniciales,
   DDL único, conservación de filas/columnas originales, valores técnicos
   declarados, catálogo esperado, pruebas protegidas, Auth, economía, ledger
   y clasificación final. Seguridad contrasta la referencia y la fotografía
   inmediatamente anterior al DDL. Lecturas en la misma conexión instaladora
   evitan autobloquear un observador paralelo.
7. Registrar intención de COMMIT antes de enviarlo. Exigir respuesta COMMIT;
   cerrar y abrir otra conexión para confirmar persistencia. Si falta el acuse,
   el estado es incierto: no afirmar rollback ni continuar al frontend.
8. Sólo después del backend verificado: commit exclusivo, preservación de
   cambios locales ajenos, push confirmado, workflow del commit exacto y
   todos los recursos públicos comparados por estado HTTP/tamaño/SHA-256.

No hay reintento de migración. Antes de COMMIT un fallo ordena ROLLBACK y exige
acuse; sin acuse queda incierto. Tras COMMIT cualquier fallo de Git, workflow
o recursos se informa como PUBLICACIÓN PARCIAL. Una ejecución correcta acaba
en PUBLICADO Y VERIFICADO; un ensayo íntegro aislado acaba en APTO LOCAL.

Si sólo está pendiente el workflow/CDN, el comando de lectura
`verify --manifest FILE --run DIR` vuelve a cotejar el commit y los recursos;
no reejecuta migración ni push. Conserva el resultado original y escribe una
evidencia adicional de verificación. Ante un intento fallido o incierto se
debe reconciliar el estado efectivo con los archivos del intento, documentar
causa/corrección/seguridad vigente y autorizar otra ejecución en otro directorio.
No se borra el lock ni se sobreescribe una marca anterior.

## Comparaciones y evidencia reutilizable

La comparación económica usa las relaciones y alias de filas completas
declarados por el colector común `snapshotSources`, tanto públicos como privados.
Sólo proyecta columnas nuevas de `appendedColumns`: no deben existir en las
filas anteriores y todas las filas posteriores deben contener exactamente su
valor constante declarado. Antes del DDL su ausencia es normal. El resto de
campos, filas y colecciones se compara íntegramente; relaciones desconocidas,
valores distintos, formas incompletas y alteraciones económicas bloquean.
El verificador económico independiente recibe siempre la fotografía posterior
completa, sin quitar columnas. Catálogo, constantes técnicas y conservación de
las filas originales se comprueban además por sus gates propios. No hay
excepciones por publicación o por tabla. Las regresiones están en
`tests/publication/financial-projection.test.cjs` y la validación oficial.

El heartbeat del respaldo conserva su intervalo de 15 segundos. Sus consultas
y las del colector de metadatos comparten una cola de conexión durante el
respaldo, preservando parámetros, resultados y errores de cada llamada. No se
solapa con una consulta activa ni con otro heartbeat; una consulta activa ya
mantiene ocupada la conexión. Antes del ROLLBACK espera
el heartbeat propio pendiente. Registra fallos síncronos y asíncronos como
bloqueantes, sin reintentarlos ni alterar tiempos de espera. Regresiones:
`tests/publication/backup-heartbeat.test.cjs`.

Se mantienen inventarios y filas anteriores estrictos. Las cinco tablas
dinámicas Auth/app_sessions tienen la auditoría nativa existente; no se omiten.
Credenciales, propietarios, vínculos, roles, revocaciones, columnas desconocidas
y cambios sin trazabilidad siguen bloqueando. Se aceptan metadatos/IP/actividad
ordinaria sólo con la evidencia y observaciones nativas que acreditan su
compatibilidad. Un cambio de contexto no explicado no se declara benigno.

ACL se leen como conjuntos nativos con aclexplode: grantor, grantee, privilegio
y grant option conservados; las pertenencias y atributos de roles siguen
estrictos. No se separan strings ACL por comas. El contexto del catálogo fija
search_path bajo savepoint y restaura el del llamante, sin cambiar funciones.
El fallback de ACL de secuencias usa `acldefault('s',owner)`, no el tipo de
tabla. El diagnóstico común `catalog.securityDetails` exige READ ONLY y
conserva ACL cruda, nulidad, privilegios predeterminados, `pg_init_privs`,
pertenencia a extensiones, roles, membresías y consultas nativas de privilegio
y opción de concesión. Es evidencia de diagnóstico, nunca un sustituto del
comparador ni autorización para adoptar permisos nuevos. Las consultas nativas
de privilegio de objeto no acreditan por sí solas el acceso completo a una RPC.
Una restauración puede recrear miembros de extensiones bajo otro propietario
u omitir ACL iniciales que pg_dump no serializa. No declarar equivalencia por
ese motivo: conservar el bloqueo hasta acreditar y reproducir los metadatos y
permisos efectivos originales en la copia, sin modificar producción. No omitir
objetos ni normalizar propietarios o ACL para superar este control. Regresiones
específicas: `node --test tests/publication/catalog-security.test.cjs`, incluidas
también en la validación oficial completa.
Las representaciones decimales se normalizan exactamente, sin Number para
comparar dinero; fechas con zona conservan microsegundos. Los fingerprints de
filas se calculan nativamente, en UTC y con normalización numérica explícita;
la proyección elimina sólo columnas técnicas declaradas y validadas por separado.
La fila de ledger nueva se excluye de la huella antigua sólo después de validar
su versión, nombre, sentencia exacta y toda la historia anterior.

El grafo de seguridad exige las relaciones de identidad, roles y vínculos que
usa ELARA. Los catálogos adicionales `public.permissions` y
`public.role_permissions` se inspeccionan cuando existen; su ausencia se registra
explícitamente con `present:false`, nunca se omite del contraste. Su aparición,
desaparición o cambio de filas bloquea el comparador estricto del grafo. El
catálogo aprobado y las ACL continúan contrastándose íntegramente; no se admite
la ausencia de una relación obligatoria ni un inventario incompleto.

El clasificador existente exige PID/identidad/transacción, dirección de espera,
grafo, objeto, lock mode y tiempos. Una lectura sólo pasa con contrato READ ONLY
de servicio acreditado y catálogo exacto; SELECT por sí solo no basta. Escrituras,
bloqueadores externos, ciclos, esperas excesivas y evidencia ambigua ordenan
rollback. No hay excepción por tabla ni número de migración.

Las recetas de evidencia incluyen id, kind functional/regression/visual/static,
inputs file/sha256, depends (otras recetas), runtime y cobertura. Una prueba
válida se certifica sin ejecutarla de nuevo:

```powershell
node scripts/publication.cjs certify --recipes docs/releases/recipes.json --id TEST_ID --result temp/test-result.json --output temp/test-certificate.json
```

El resultado original debe estar pinado como input y contener comprobaciones
positivas completas; no basta un booleano sin resultados. El certificado vincula
todos los inputs y dependencias transitivas, Node y el validador de equivalencias.
No sustituye la revisión de que se han declarado todas las dependencias relevantes.
Un cambio invalida los dependientes correspondientes; una prueba fallida no se
reutiliza. El manifiesto de ejecución y su autorización vinculan además todo el
toolchain y las imágenes Docker. Las pruebas funcionales requieren cobertura de
sus artefactos, y autorización exige evidencia de regresión específica.

**Nunca reutilizables como sustituto de controles vivos:** versión productiva,
respaldo/restauración para el intento, configuración Auth, preflight, permisos y
sesiones vigentes, economía, concurrencia, acuse/persistencia de COMMIT,
workflow y recursos públicos. Las evidencias de comportamiento funcional y
visuales sí son reutilizables mientras artefactos y dependencias lo permitan.

## Límites deliberados de v1

DPAPI exige Windows y el mismo usuario; el destino remoto implementado es el
pooler Supabase de ELARA con certificado CA pinado. Docker necesita las imágenes
oficiales ya disponibles, verificadas por image_id; no se descargan imágenes
durante una publicación. El contrato de ledger es schema_migrations.

El extractor admite BEGIN/COMMIT externos y cuerpos dollar-quoted; rechaza
transacciones anidadas, DDL no transaccional, metacomandos y dialectos escapados
no acreditados. No intenta interpretar cualquier SQL ni autorizar datos nuevos
económicos. Una conversión de datos, seed no vacío o plataforma distinta necesita
una extensión generalizable probada y revisada del procedimiento común.

Los probes, referencias e inputs deben ser artefactos revisados: los hashes no
demuestran por sí solos que un test sea suficiente. Los recursos se verifican
con el workflow; los avisos/advisors externos, cuando proceda consultarlos, se
incorporan como evidencia de seguridad vigente sin suplantar estos gates.
Este desarrollo no ha conectado con producción ni ejecutado Git commit/push.
La primera publicación real con v1 debe permanecer controlada y autorizada.

El adaptador aislado psql enlaza enteros seguros y texto con parámetros nativos;
rechaza NULL SQL, objetos y otros tipos no acreditados. La cadena `NULL` es
texto. Los probes Auth serializan sus claims como JSON de texto. El conector
remoto pg conserva su binding nativo; no se interpolan credenciales ni claims
en sentencias SQL.


## Actividad de sesiones durante una publicación

El invariante APP_INVARIANT_active_context permanece obligatorio. La captura
nativa incorpora las asignaciones de roles con sus intervalos, los límites
Auth y el inventario completo de auditoría por ID y hash de fila. Un cambio
de contexto sólo se acepta con cadena íntegra de eventos del trigger, misma
identidad y sesión, roles previamente asignados y vigentes para origen y
destino, renovación Auth acreditada cuando sea necesaria y sesión no revocada.
El contrato RPC y sus permisos siguen sujetos al catálogo aprobado. Las ACL
efectivas deben impedir escrituras directas o invocar el escritor de auditoría
a anon/authenticated; los privilegios de infraestructura no se convierten en
autorización de una sesión de aplicación.

La reconciliación verifica también transiciones múltiples y vueltas al perfil
inicial. Ningún evento histórico puede modificarse ni desaparecer. Un nuevo
evento sin linaje probado bloquea; tampoco se aceptan asignaciones de roles,
cambios de identidad, permisos, ámbito operativo, límites Auth o campos
desconocidos como navegación ordinaria. La existencia del perfil de destino
no acredita autorización. La igualdad económica y el control de concurrencia
son gates independientes y permanecen estrictos.

Los heartbeats deben avanzar sin retroceder; la vigencia nativa incluye
not_after. Se conservan las comprobaciones de rotación, login/logout auditados,
credenciales, membresías, revocaciones, RLS y SECURITY DEFINER. No se termina
ninguna sesión ni se exige inmovilizar la navegación para publicar. Ante una
actividad que no pueda explicarse con evidencia suficiente, se detiene el
intento para reconciliarla; no se amplían ventanas ni se omiten invariantes.

Regresiones específicas: node --test tests/publication/session-activity.test.cjs.
La validación oficial incluye estas pruebas. Los snapshots anteriores sin
evidencia de actividad no habilitan cambios de contexto por sí solos.
