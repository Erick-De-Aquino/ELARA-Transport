# Edición administrativa de clientes — 0075 local

## Revisión local de compatibilidad de transición — 07/12/2026

Esta revisión corrige exclusivamente la comprobación de capacidad previa a editar. Sustituye la preparación anterior del frontend; no modifica el SQL ni instala o publica nada. La causa era un botón habilitado por rol que llamaba directamente al contexto de 0075, incluso cuando el backend solo tenía 0074. El mensaje de error posterior evitaba escrituras, pero no cumplía la nueva condición de no intentar una RPC inexistente.

### Detección y autorización

Se reutilizan la lectura paginada vigente y `shareRead`, sin una RPC nueva, credenciales privilegiadas ni sondeo periódico. `ElaraOperationalData.customerProfileProjectionAvailable()` solo es verdadero tras terminar correctamente una lectura completa de Clientes mediante `v_customer_profiles`, sin fallback. La lectura sigue su RLS normal. En 0074, la vista ausente activa la lista explícita de columnas operativas ya aprobada y la capacidad queda falsa: no se llama a ninguna RPC de 0075.

La prueba se invalida al empezar una nueva lectura de clientes, ante fallo, reset, nueva generación/vista, cambio de sesión/contexto, cliente Supabase o endpoint. No se convierte una respuesta errónea o incompleta en disponibilidad. Una lectura pendiente conserva capacidad desconocida/falsa.

Después de confirmar la vista, la ficha consulta una vez `get_customer_profile_edit_context`, mediante la sesión normal y con reutilización de lecturas simultáneas. Solo la respuesta íntegra, autorizada y `editable=true` habilita «Editar». Hasta entonces el botón está deshabilitado y muestra una explicación. La respuesta se conserva únicamente para esa ficha/sesión; abrir el formulario reutiliza ese contexto, sin otra consulta idéntica. El backend sigue revalidando permisos, elegibilidad y versión al guardar.

El manejador delegado y `openCustomerProfileEdit` comprueban además la capacidad, propietario de ficha vigente, contexto administrativo, sesión, cliente y endpoint: una invocación directa no elude el bloqueo. Actualizar o volver a abrir la ficha repite la comprobación, lo que permite reconocer 0075 después de instalar, sin polling. La ausencia de prueba siempre bloquea.

Empresas permanecen bloqueadas localmente sin consultar una RPC de edición; identidades compartidas se bloquean mediante el contexto autorizado del backend. Se conserva la recuperación de una solicitud anterior incierta: si la identidad pasó a compartida, solo permite «Comprobar cambio anterior», con el patch congelado y la edición bloqueada; las garantías del backend siguen vigentes. No habilita nuevas ediciones sobre esa identidad.

### Comportamiento validado

- Frontend nuevo + 0074: listado, ficha y navegación operativos; «Editar» deshabilitado; ninguna llamada a RPC de 0075 ni escritura.
- Frontend nuevo + 0075: tras confirmar proyección y autorización, edición disponible para particular elegible, con los mismos cinco campos.
- Capacidad pendiente, red, permisos insuficientes, datos incompletos o contexto obsoleto: acción bloqueada y mensajes comprensibles; nunca habilitación por error.
- Cambio de 0074 a 0075: reconocido al actualizar/reabrir, sin consultas repetidas en segundo plano.

### Alcance de esta revisión

Solo cambian respecto al paquete anterior: `src/js/customers.js`, `src/js/operational-data.js`, `tests/customer-profile-edit.test.cjs`, `tests/customer-profile-edit.visual.cjs` y este informe. Los otros cuatro archivos del inventario permanecen exactos, incluido el SQL con SHA-256 `0ba4d7af0c952e11e3f3b798d845d966774c49e59631d967ab45e1a3f1ad502e`. El inventario previo se conserva en `temp/customer-profile-edit-0075-before-capability-inventory.json`. El inventario actualizado usa el mismo destino `temp/customer-profile-edit-0075-inventory.json`.

### Resultados de esta revisión

54/54 pruebas específicas y 142/142 en las suites afectadas (edición, presentación de clientes y empresa/creación), sin omisiones ni cancelaciones. Registros: `temp/customer-0075-capability-specific.log` y `temp/customer-0075-capability-regression.log`. Las 15 pruebas específicas añadidas cubren 0074 sin RPC, 0075 autorizado, capacidad desconocida, red/permisos, invocación directa, actualización, empresa, identidad compartida, prueba positiva invalidada y respuestas tardías de otra sesión.

Chromium del editor: seis anchos 320/390/640/768/1024/1440. Además ocho comprobaciones de transición repartidas entre 320 y 1440: 0074 sin RPC, autorización pendiente→confirmada, error de red y permiso insuficiente. Evidencia definitiva: `C:/Users/erick/AppData/Local/Temp/elara-customer-edit-0075-iYuFdF/metrics.json`; capturas `320-0074-disabled.png`, `1440-0074-disabled.png`, `320-edit.png` y `1440-edit.png`. Registro: `temp/customer-0075-capability-visual-final.log`. El fixture respeta las columnas explícitas del fallback; se comprueba también que las observaciones internas no aparecen en la lectura de transición con 0074.

Regresión visual anterior de Clientes: cinco anchos 390/640/768/1024/1440 aprobados con el script existente sin modificarlo. Su importación ejecuta además 54 pruebas, todas aprobadas. Evidencia nueva: `C:/Users/erick/AppData/Local/Temp/elara-customers-HAT6hQ/metrics.json`; registro `temp/customer-0075-capability-visual-regression.log`.

La versión anterior publicada de Clientes se cargó desde los blobs exactos de `0f3d54b538ab339fa0598994b2758f329fae5954` en un contexto aislado con esquema de lectura compatible con 0074: listado, detalle, búsqueda y paginación disponibles, cero llamadas a RPC nuevas y cero escrituras. Evidencia: `temp/0075-previous-client-local-probe-safe.json`. No es una comprobación autenticada de producción ni demuestra compatibilidad del código antiguo después de instalar 0075.

Suite global definitiva completa: **1.268/1.268 aprobadas**, cero fallos, cancelaciones, omisiones o pendientes; duración 505.731 ms. Registro: `temp/customer-0075-capability-global.log`. Incluye los 54 casos específicos finales. Las cifras y evidencias de las secciones posteriores describen la validación previa y se conservan como antecedentes, no se presentan como ejecuciones nuevas. El ensayo nativo de 40 escenarios corresponde al SQL idéntico ya validado; no se ha repetido como ejecución nativa nueva en esta corrección exclusivamente frontend.

Verificación final de integridad: los nueve archivos del paquete se comprueban por SHA-256 en trabajo, blobs originales del índice aislado y checkout limpio autocrlf=false/eol=lf. El índice real no se modifica. Los 494 archivos originales fuera del alcance permanecen intactos. Se mantienen los cuatro archivos del paquete que no necesitan cambios, incluido SQL. `git diff --check` y la comprobación de whitespace del índice aislado correctos. El checkout construye y verifica el inventario esperado completo de 58 recursos. Inventario final: `temp/customer-profile-edit-0075-inventory.json`; conserva el hash externo de este informe y las huellas de blobs con y sin filtros. El único archivo que requiere conservar su blob original para evitar normalización convencional continúa siendo `tests/services-presentation-harness.cjs`.

**Dictamen de la revisión: APTO LOCAL para solicitar autorización posterior de publicación.** La condición de transición queda cubierta en aislamiento y se conservan los cinco campos. No se ha hecho commit, push, despliegue, instalación de 0075 ni ninguna escritura de producción.

### Riesgos y secuencia posterior

1. Solicitar autorización posterior sobre el nuevo inventario y hashes. Repetir preflight completo y respaldo fresco cifrado/restauración aislada antes de publicar o instalar.
2. Publicar exactamente el frontend corregido, verificar todos los recursos y comprobar autenticadamente la consulta con 0074, sin guardar clientes.
3. Coordinar recargas administrativas por los mecanismos existentes. No cerrar sesiones ni invalidar Auth sin autorización. No afirmar que las pestañas antiguas estén actualizadas sin evidencia.
4. Si persisten clientes antiguos que usan SELECT * y no hay transición segura, detener la instalación y presentar alternativas. Esta corrección no hace compatible el frontend antiguo con la restricción de columna.
5. Solo tras superar esos controles, instalar 0075 y verificar integridad/ACL/RLS/privacidad mediante lecturas. Reabrir/actualizar fichas para confirmar capacidad. Mantener escrituras de prueba en aislamiento y no restaurar permisos amplios para resolver errores de clientes antiguos.

Pendientes: autorización de despliegue, nuevo respaldo y comprobaciones remotas/autenticadas; pruebas en teléfonos físicos. Ningún cambio en usuarios, conductores, servicios, datos fiscales o financieros.

Fecha: 07/12/2026, Europe/Madrid. Base: `0f3d54b538ab339fa0598994b2758f329fae5954`, hasta 0074. Referencia: `docs/customer-edit-audit.md`, conservada sin cambios. Intervención exclusivamente local; no consultas ni escrituras de producción, instalación remota, commit, push o despliegue.

## Alcance e interfaz

Se reutilizan la ficha operativa, su modal, los estilos y componentes de formulario existentes y el cargador de datos autorizado. No se reactiva la edición mock. Acción «Editar» para Administración y Superadministrador, con exactamente cinco campos:

| Campo | Fuente vigente |
|---|---|
| Nombre | `persons.first_name` |
| Apellido | `persons.last_name` |
| Teléfono | `persons.phone` |
| Correo | `persons.contact_email` |
| Observaciones administrativas | `customers.internal_notes` |

`persons.notes`, `companies.notes` y `customers.billing_notes` son conceptos distintos y permanecen intactos. No se fusionan, copian ni editan. Los campos opcionales pueden vaciarse a NULL. Nombre y apellido son obligatorios; el contrato valida los valores enviados, con límites de 200 caracteres por nombre, 50 para teléfono, 254 para correo y 10.000 para observaciones. Son límites de la nueva operación, sin nuevas restricciones de tabla ni conversión forzada de valores heredados intactos.

Solo se envían cambios reales. Se normalizan espacios y correo del campo cambiado; los valores heredados no modificados se conservan. Se mantienen búsqueda, filtros, página y UUID de ficha. Cancelar, X, fondo y Escape avisan si hay cambios; se protege también la salida del navegador. La navegación interna por cambio externo de ruta conserva su comportamiento anterior y no incorpora un nuevo guardián global.

El guardado bloquea el doble clic. Cada solicitud conserva UUID, versión y patch inmutables en un diario de sesión, separado por actor/contexto/endpoint. Ante resultado incierto se consulta primero el recibo y solo se reenvía la misma operación si no hay recibo. Un error de lectura del recibo no borra el diario. Tras éxito y fallo de recarga se informa «guardado» y se reintenta exclusivamente la lectura. No se muestran errores SQL internos.

## Contrato y seguridad

Migración aditiva preparada: `20261207140254_0075_customer_profile_edit.sql`. No instalada. SHA-256: `0ba4d7af0c952e11e3f3b798d845d966774c49e59631d967ab45e1a3f1ad502e`.

- `get_customer_profile_edit_context(uuid)`: elegibilidad, valores y versión agregada del cliente y persona, calculada en servidor.
- `admin_update_customer_profile(uuid,uuid,text,jsonb)`: UUID idempotente, cliente, versión esperada y patch con lista explícita de cinco claves; rechaza claves desconocidas/protegidas y tipos inválidos.
- `get_customer_profile_edit_receipt(uuid)`: resultado de la operación propia, sin acceso directo al diario privado.
- `read_customer_profile_observations(uuid)`: observaciones únicamente para administración autorizada, NULL para conductor.

Las operaciones exigen identidad administrativa y contexto REAL. Se usan bloqueos transaccionales del UUID y de duplicados compatibles con 0048, bloqueo de persona y cliente, nueva comprobación de elegibilidad y comparación de versión. Dos ediciones distintas no pueden sobrescribirse; una repetición idéntica confirmada devuelve el recibo. Un mismo UUID con payload distinto se rechaza. Se exige READ COMMITTED. Persona, cliente, auditoría y recibo son atómicos, incluido un fallo diferido en COMMIT.

Se conservan las reglas existentes de duplicado evidente: correo coincidente o teléfono con nombre y apellido coincidentes. No se añade unicidad de nombre, teléfono o correo al esquema. Editar observaciones no fuerza la corrección de duplicados históricos de identidad.

Auditoría: actor, fecha administrativa del servidor, UUID de solicitud, campos cambiados y valores anteriores/posteriores. No se consume un nuevo código de cliente al editar. No hay UPDATE directo desde el navegador.

### Casos bloqueados

No se edita una empresa: no tiene el mismo significado de nombre/apellido y sus datos legales quedan fuera de alcance. Se bloquea toda la operación cuando la persona está referenciada por usuarios, conductores, contactos empresariales, proveedores, propietarios externos, otro cliente o pasajeros enlazados. Se consideran referencias históricas/inactivas para evitar propagaciones silenciosas. No se duplica ni desvincula la persona, ni se modifica Auth o un contacto ajeno. La ficha explica el bloqueo.

### Privacidad efectiva

Se detectó que el permiso de tabla permitía leer `internal_notes` a un conductor que podía ver la fila. La corrección retira únicamente SELECT general de `customers` para `authenticated` y concede SELECT de todas las demás columnas existentes. No modifica las políticas RLS ni roles. La nueva vista `v_customer_profiles`, SECURITY INVOKER, conserva RLS y datos operativos; proyecta observaciones mediante la función administrativa. Las consultas directas a la columna, SELECT *, JSON de fila y vista scoped ya no pueden extraerlas como conductor. El diario privado no tiene acceso API.

El cargador usa esta vista. Durante una publicación escalonada anterior al backend admite solo el error de vista inexistente, leyendo una lista explícita de columnas sin observaciones. Un error de permisos o red no activa ese fallback. No se promete una reforma de privacidad de todas las notas del modelo: las notas de persona y fiscales conservan su significado y contratos previos.

## Historia e integridad

No hay DML de migración sobre datos de negocio, relleno de snapshots ni reconstrucción histórica. Las pantallas que ya resuelven el nombre actual por relación mostrarán el nombre vigente corregido; esto no modifica el servicio histórico. Pasajeros, documentos fiscales, direcciones, servicios, asignaciones, contratos 0050/0063/0066–0074, precios, pagos, cajas y rendiciones permanecen intactos. La actualización explícita se limita a los cinco atributos y metadatos normales de modificación, más auditoría y recibo nuevos.

## Validación

El ensayo nativo final aprobó 40 escenarios en PostgreSQL 17.12: edición de los cinco campos, valores opcionales, whitelist y validación, recibo tras COMMIT, payload incompatible, versiones obsoletas, auditoría, permisos y privacidad real de columna/JSON/vista, teléfono operativo autorizado 0072, dos sesiones concurrentes, REAL/QA, usuario/conductor/pasajero/contacto compartidos, empresa bloqueada, creación 0074 con y sin asignación, duplicados, fallo diferido en COMMIT y conservación de todas las filas originales ajenas. Compara también las definiciones preexistentes y los datos antes/después de instalar. Base temporal del último ensayo: `elara_0075_15448af825e740a4acd670d7e9698a99`, eliminada por el ensayo. Registro: `temp/customer-edit-0075-native-final.log`.

La primera suite global completa aprobó 1.253/1.253, sin fallos, omisiones ni cancelaciones (599.127 ms). La regresión visual posterior detectó que insertar «Editar» antes de la acción de estado desplazaba esta en móvil: se corrigió únicamente el orden de inserción, colocando «Editar» después de las acciones existentes. No se debilitó la comprobación visual. Tras ese cambio se repitieron las pruebas afectadas y la suite global completa: **1.253/1.253 aprobadas, cero fallos, cancelaciones, omisiones o pendientes**, duración 521.868 ms. Registro definitivo: `temp/customer-edit-0075-global-approved.log`. Un intento visual anterior terminó por timeout CDP y no se cuenta como aprobado.

Las pruebas nativas usan exclusivamente PostgreSQL 17.12 en `127.0.0.1:15436`, base temporal independiente, contratos reales hasta 0074 y 0075. No usan URL remota, PGlite ni sustituyen COMMIT por simulación. El ensayo elimina únicamente su base temporal al terminar. Las pruebas Chromium usan datos aislados y RPC de presentación; no son comprobaciones de producción ni de teléfonos físicos.

Pruebas específicas finales: 39/39, sin omisiones, después de corregir la posición de «Editar». Cubren precarga exacta, campos individuales/múltiples, validación, valores opcionales y heredados intactos, descartes, roles y casos bloqueados, doble envío, respuesta perdida con/sin COMMIT, reapertura con diario, errores del recibo, sesión obsoleta, éxito con recarga fallida, fallback de despliegue seguro y denegación sin fallback.

Chromium del editor: 320, 390, 640, 768, 1024 y 1440 px, seis escenarios aprobados. Campos dentro del modal, sin desbordamiento, teclado/foco, Escape con descarte, validación sin escritura, guardado único, recarga y búsqueda posterior. Evidencia: `C:/Users/erick/AppData/Local/Temp/elara-customer-edit-0075-pnoP0H/metrics.json`; capturas `320-edit.png` y `1440-edit.png`, revisadas visualmente.

Regresión Chromium del módulo anterior: cinco anchos, 390/640/768/1024/1440, aprobados sin modificar su script ni expectativas. Mantiene alineación del encabezado, navegación, creación, estado, detalle, historial y contactos. La importación del script ejecutó además sus 54 pruebas, todas aprobadas. Evidencia: `C:/Users/erick/AppData/Local/Temp/elara-customers-5Pk6vS/metrics.json`; captura `390-detail.png` revisada. Registro: `temp/customer-edit-0075-visual-regression-final.log`.

Comandos reproducibles (dependencias locales ya disponibles):

```powershell
$env:ELARA_PGLITE_ROOT='C:\Users\erick\AppData\Local\Temp\elara-0048-runtime\node_modules'
$env:ELARA_SUPABASE_SDK_FILE='C:\Users\erick\AppData\Local\Temp\elara-supabase-2.118.0.js'
node --test tests/customer-profile-edit.test.cjs
node tests/customer-profile-edit-0075.local.cjs
node tests/customer-profile-edit.visual.cjs
node tests/customers-presentation.visual.cjs
node --test --test-concurrency=2 tests/*.test.cjs
git diff --check
```

## Inventario y bytes

Nueve archivos del encargo, tres existentes modificados y seis nuevos. Los 497 archivos originales se congelaron antes de implementar en `temp/customer-edit-0075-before.json`: los 494 fuera del alcance se comparan por SHA-256, incluyendo documentos y trabajos locales preexistentes. No se modifican migraciones anteriores ni el informe de auditoría.

| Archivo | SHA-256 |
|---|---|
| `src/js/customers.js` | `5be18c96dca3c12e489015fe7edb3747dcc5ab5313191e6f043cf948c02bf058` |
| `src/js/operational-data.js` | `d1b7a867d708a4a69e9af00f5c76a88ac3880273c817d8eefdf646c3f7ee3777` |
| `tests/services-presentation-harness.cjs` | `4703a9ef9a0523dd199bade197c48d9d822ee74ee674a9931325a2cdba49fc98` |
| SQL 0075 | `0ba4d7af0c952e11e3f3b798d845d966774c49e59631d967ab45e1a3f1ad502e` |
| `tests/customer-profile-edit-0075.local.cjs` | `4efa5e46c793fdaff0e37195537829974fd357257cb2d0d9302433187f5c69fd` |
| `tests/customer-profile-edit-harness.cjs` | `6e7c62d514a9b11ca2242e364e7561bf03ec43a3cce235535118ca515e1a83e9` |
| `tests/customer-profile-edit.test.cjs` | `db83898457e49b03a27f41218eef53893c459d20dc6046023c7b40a9b95dccce` |
| `tests/customer-profile-edit.visual.cjs` | `ac72cd327c89ef26a859c2cb92439dc7581cc1cd2deccb490b7b541505716566` |
| Este informe | Hash externo en el inventario, para evitar una referencia circular |

Inventario verificable de los nueve: `temp/customer-profile-edit-0075-inventory.json`. El ensayo `temp/customer-0075-final-proof.cjs` usa índice y almacén de objetos aislados bajo temp: blobs originales `hash-object --no-filters`, comparación con contenido preparado y checkout limpio con autocrlf=false/eol=lf equivalente al consumidor Linux. No modifica el índice real ni crea commit. Compara además el blob que producirían los filtros normales de Git. Para publicar posteriormente se deben preservar los bytes aprobados y repetir estas comprobaciones; no cambiar .gitattributes ni configuración global.

La comparación detecta normalización con un alta convencional únicamente en `tests/services-presentation-harness.cjs`. Su blob original probado preserva los bytes y debe utilizarse en una publicación posterior autorizada. Los otros ocho archivos no cambian con el filtro normal vigente.

El checkout aislado produce y verifica los 58 recursos de Pages. Hash del paquete local corregido de recursos: `5bf6bf8052eac4fd7c372a9b32054fcf14a14cc202d299f3af41fc01a98aa108`. Su metadato source_commit corresponde a HEAD base, pues todavía no existe commit del encargo; al publicar deberá regenerarse y verificarse el manifiesto con el nuevo commit. Los temporales, logs, bases y evidencias no forman parte del paquete autorizado.

## Procedimiento posterior, sujeto a autorización

1. Revalidar inventario, bytes originales, historial remoto hasta 0074, ausencia de cambios incompatibles y preflight de integridad vigente. Obtener respaldo fresco cifrado, restaurarlo en entorno aislado y verificar recuperación antes de instalar.
2. Publicar primero el frontend compatible con 0074, comprobar recursos y lecturas, y recargar las sesiones abiertas antes de instalar. El editor todavía mostrará que el contrato no está habilitado. Un frontend antiguo con SELECT * fallará al retirar el permiso general de la tabla: publicar primero no actualiza por sí solo las pestañas ya abiertas. Es necesario coordinar la recarga; ante ese error posterior se debe actualizar la interfaz, sin restituir acceso a observaciones.
3. Aplicar exclusivamente 0075 de forma transaccional, registrando su hash y migración. No modificar datos de clientes para probar la instalación. Si existe un fallo crítico, ROLLBACK y detenerse.
4. Verificar por lecturas definición/propietarios/ACL/RLS, vista, contratos, integridad financiera, servicios e historial antes/después; comprobar ficha como administración y datos operativos como conductor, sin observaciones privadas.
5. Comprobar formulario de cinco campos, casos bloqueados y móvil/escritorio en lectura. Cualquier ensayo real de edición requiere cliente y autorización específicos; no usar clientes de producción como fixtures.
6. Ante respuesta incierta de una futura edición, conservar UUID y payload, consultar recibo y estado antes de reintentar. No borrar recibos ni revertir ediciones mediante SQL manual. Un problema posterior a instalación requiere diagnóstico y reparación autorizada; no restaurar producción ni devolver permisos de observaciones silenciosamente.

Limitaciones: empresas e identidades compartidas bloqueadas deliberadamente; verificación futura autenticada y en teléfonos físicos pendiente. No se inicia gestión de usuarios ni edición fiscal.

## Dictamen

Dictamen previo a la corrección de capacidad: APTO LOCAL con las limitaciones entonces documentadas. El dictamen de la revisión actual se establece en la primera sección y sustituye este antecedente. La migración no está instalada y no existe commit, push ni despliegue de esta intervención.
