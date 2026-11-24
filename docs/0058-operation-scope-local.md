# 0058 — Separación QA / operación real (implementación LOCAL)

Actualización de preparación: [preflight final y clasificación propuesta del 22/11](0058-final-preflight.md), con recuentos completos y fases separadas. Ese informe incorpora la apertura cero confirmada y sustituye los pendientes históricos de identidad/clasificación que resuelve, sin autorizar instalación ni activación.

Estado: implementada localmente, sin instalación remota ni autorización de despliegue. No registrar servicios reales hasta aplicar y validar la transición. Fecha formal: 01/12/2026 00:00 Europe/Madrid = 30/11/2026 23:00 UTC. No hay automatización de corte.

## Contrato y alcance

Una sola base y las mismas tablas, relaciones y fórmulas financieras. La migración `0058_operation_scope.sql` añade un registro privado persistente por (tabla, UUID), con origen pending / qa / real, digest del snapshot revisado, actor y motivo. Los datos estructurales y la auditoría/identidad de seguridad permanecen fuera de esa clasificación; el manifiesto identifica explícitamente ese conjunto.

Los registros existentes se inventarían como **pending**, nunca como QA por fecha o por ausencia de marcador. Revisarlos no modifica importes ni borra relaciones. Las nuevas filas se registran pending mientras la transición está desactivada; después del sellado, se registran real en la misma transacción que su alta. No existe un parámetro del navegador para imponer un origen ni cambiarlo tras el sellado.

La instalación no activa nada, no crea cuentas Auth, no revoca roles/sesiones y no cambia saldos existentes. Añade únicamente metadatos de clasificación pendientes y objetos de separación. El propietario ha descartado el alta provisional de servicios reales por manifiesto manual: **se espera a la aplicación y validación completas**.

## Lecturas y escritores

- 55 tablas de dominio conservan forma, PK y FK. Se añaden políticas SELECT restrictivas que mantienen su RLS anterior y, tras activar, admiten únicamente origen real.
- Esquema no expuesto a la Data API `elara_scoped`: vistas simples de las mismas tablas, con security_invoker. Sirven de punto común de lectura para el backend y conservan columnas/tipos. No replican datos ni fórmulas.
- 169 funciones existentes y 19 vistas delegan sus lecturas de dominio a esa capa. Las firmas, propietarios, ACL, search_path, volatilidad y fórmulas originales se conservan; la diferencia semántica deliberada después de activar es que QA/pendientes no son elegibles ni forman parte de agregados. Antes de activar, las lecturas conservan el ámbito anterior.
- El generador usa un lexer que evita cambiar comentarios/literales; produce SQL estático revisable, con pin de cuerpo previo de cada función y definición previa de cada vista. La instalación aborta ante deriva. No se reescribe SQL remoto dinámicamente.
- Triggers de escritura comprueban sesión, identidad del registro, referencias de dominio y referencias polimórficas de origen. QA/pendientes no pueden mutarse durante operación real; tampoco se permite borrado físico. No se desactivan guardas financieras, restricciones ni RLS.
- La revisión previa al sellado exige un digest de la fila actual y motivo. Un cambio en una fila pendiente de transición invalida su revisión. La activación comprueba nuevamente los snapshots y la coherencia del grafo. Una transacción real no puede tener hijos financieros QA; los maestros compartibles pueden tener historia QA sin convertirse por ello en QA.
- Escrituras y transición se coordinan con bloqueo asesor y bloqueo de estado; se relee el estado después de esperar y una transacción REPEATABLE READ con snapshot obsoleto debe fallar antes de escribir. Los locks de tablas de activación se piden NOWAIT para no resolver carreras mediante desactivar restricciones.
- Los cuerpos de las funciones de 0057 y sus dos sustituciones de 0051 permanecen intactos. Se endurece el punto común privado `control_0051_request` para impedir preparar/repetir acceso a un conductor QA una vez sellado. Un trigger adicional impide activar vínculos a conductor QA. Revocar accesos históricos sigue siendo posible mediante 0051.

Las 169 sustituciones son una delegación transversal de lectura requerida por los diez módulos y sus guardas; modificar solo Reportes habría dejado cálculos de caja y elegibilidad contaminados. Revisar el inventario completo en `0058-local-manifest.json` antes de cualquier autorización. La evidencia local no sustituye el preflight de firmas/ACL/estructura en producción.

## RPC nuevas

| Función | Uso / autorización |
|---|---|
| get_operation_scope_context() | Lectura de sesión vigente; contrato 0058, enabled, corte y zona |
| admin_review_operation_origin(text,uuid,text,text,text) | Revisión de fila existente; solo Erick/Roner en contexto Superadministrador, snapshot exacto, motivo y auditoría |
| admin_prepare_operation_opening(uuid,uuid,text,text,text,numeric,timestamptz,text) | Preparar una nueva caja central real con importe/evidencia confirmados y recibo idempotente; solo propietarios Superadministrador |
| get_operation_period(integer,text) | Intervalo anual operativo para administradores; calendario Madrid, criterio explícito; no es declaración fiscal |
| elara_private.activate_operation_scope(text) | Activación excepcional de despliegue; privada, sin EXECUTE para anon/authenticated/service_role; no llamada por frontend |

La revisión es autorización de origen, no autorización financiera implícita. Los UUID de Auth protegidos son los documentados en el inventario: Erick f76fbd6c-f77d-49a5-8a4e-b2f02671a690 y Roner 08fe9ff9-4f09-4d35-820f-5568f8414b99. Ambos deben seguir activos, con personas reales y sus tres roles necesarios vigentes. Las demás cuentas activas bloquean el sellado inicial.

La activación es unidireccional por estos contratos; no hay botón de “volver a demo”. Si falla una verificación, su transacción revierte; después de operar realmente, no se propone revertir datos a una foto antigua.

## Caja y finanzas

La historia QA se conserva con sus saldos, aplicaciones y reservas originales. El nuevo ámbito real no la consume ni la incluye en cálculos. No se implementa ni simula annul_receivable_payment, ni se libera una asignación applied.

La apertura:
1. Exige propietario, motivo/evidencia, moneda, fecha ya efectiva e importe no negativo de hasta dos decimales confirmado expresamente, incluso cuando sea cero.
2. Si hay una central QA activa, exige su snapshot revisado y origen QA; la suspende conservando todos sus movimientos/remesas y crea una nueva central con identidad propia. No reutiliza el importe QA como apertura ni modifica sus importes.
3. Registra el importe real en opening_balance al crear la cuenta nueva sin movimientos previos, conforme al modelo existente; no crea ingreso compensatorio.
4. Conserva recibo con argumentos y actor; una repetición devuelve el mismo ID, y un payload distinto para la misma clave se rechaza.
5. No permite preparar otra apertura tras el sellado. Los movimientos reales posteriores usan los contratos financieros existentes.

El dueño debe conciliar efectivo y anticipos/obligaciones reales anteriores, para no duplicarlos como apertura. La implementación inicial prepara caja central; no ofrece aquí una operación genérica para asignar saldos arbitrarios a cajas de conductor o administrativas ya usadas. Si se requieren aperturas no cero de esas cuentas, se bloquea ese alcance hasta diseñar y probar el contrato correspondiente. La provisión normal de nueva caja de conductor sigue empezando en cero.

Los maestros reutilizados requieren revisar asignaciones y cuentas QA activas que puedan seguir ocupando índices únicos: resolver su ciclo permitido antes de sellar, nunca quitar el índice o mezclar los historiales para evitar el rechazo. Las cantidades reales iniciales de producción todavía no están confirmadas.

## Frontend local

- `supabase.js`: consulta común del contexto, comparte solo la petición en vuelo por identidad/sesión/rol; no reutiliza respuestas terminadas ni acepta una respuesta tardía de otro contexto. Solo ausencia explícita de 0058 permite compatibilidad legacy; fallos de red/permisos o contrato inválido fallan de forma cerrada.
- `operational-data.js`: valida ese contexto antes de lecturas de tablas/RPC paginadas. Con 0058 inerte bloquea la carga operativa y explica la preparación. Tras confirmar servidor real, deja de usar IDs/marcadores QA históricos como criterio de exclusión: el origen lo impone el servidor. Un cambio de sesión reinicia ese estado.
- `reports.js`: añade filtros de ejercicio calendario 2026/2027 en los chips existentes, mantiene criterios de cobro/gasto/cierre, moneda y zona Madrid. No añade gráficos ni cálculo fiscal.
- Usuarios/Configuración/portales mantienen sus permisos actuales. Los IDs históricos de usuario permanecen aunque su persona/conductor QA deje de ser un selector operativo; la ficha puede usar código como identificación de referencia. La auditoría continúa disponible al Superadministrador según su RLS.

No se cambió CSS ni se desplegó ninguno de estos archivos. Se conserva intacto `dist/pages`, el artefacto aprobado anterior. El test de empaquetado compara con su propio build temporal actual para no sobrescribirlo ni exigir que un artefacto antiguo coincida con fuentes nuevas.

## Ejercicios y obligaciones

Los filtros son de año calendario, no fijan el régimen fiscal. Separan programación, cierre/prestación, cobro, fecha de gasto y pago; no inventan fecha de factura donde no existe contrato. Una deuda conserva su ID y aplicaciones al cobrar en 2027 una operación de 2026. El año cambia el intervalo del informe, no la caja, los importes pendientes ni los contadores.

No hay cierre contable anual ni reconstrucción oficial de saldo histórico en esta intervención. La gestoría debe confirmar entidad/régimen, devengo, anticipos, facturación y rectificaciones, impuestos y reconocimiento económico antes de informes fiscales oficiales. Mantener etiquetada la deuda actual como actual, no como saldo al cierre del ejercicio.

## Reproducción local y manifiesto

- Runtime PGlite/DOM existente: ELARA_PGLITE_ROOT apunta al node_modules temporal usado por la suite.
- SDK Auth público previamente fijado: ELARA_SUPABASE_SDK_FILE apunta al bundle 2.118.0 cuyo hash comprueban las pruebas; no hay peticiones Auth reales.
- Generación: `node scripts/build-operation-scope-0058.cjs`. Construye una base aislada hasta 0057, genera el overlay/manifiesto y comprueba instalación local. No tiene cliente remoto.
- Pruebas específicas PGlite/browser: `node --test tests/operation-scope-0058.test.cjs tests/operation-scope-browser.test.cjs`.
- Runner nativo: `node tests/operation-scope-0058.local.cjs`, exclusivamente 127.0.0.1:54428, contenedor desechable dedicado `elara_scope_0058`, base con nombre aleatorio. No acepta URL de producción ni usa pgpass. Cliente pg instalado solo como herramienta temporal ignorada en temp/operation-scope-runtime, sin añadir dependencias a la aplicación.
- Suite: `node --test --test-concurrency=2 tests/*.test.cjs`, con las dos variables de runtime anteriores.
- El manifiesto fija SQL, migraciones previas, fuentes generadoras, frontend afectado y cuerpos antes/después. Es un manifiesto de trabajo local nuevo, todavía no autorizado para instalar, y no reemplaza los manifiestos aprobados de 0057/publicación.
- .gitattributes conserva los bytes de los nuevos artefactos 0058 y generadores, siguiendo el patrón existente. No se normalizaron ni modificaron migraciones anteriores; sus hashes de entrada se verifican sobre el checkout local usado para el ensayo.
- Antes de instalar, comparar entradas y metadatos contra producción mediante lecturas; cualquier diferencia exige detenerse, no regenerar silenciosamente para aceptarla.

## Validación y límites

Validación sintética anterior: suite global **835 PASS / 0 FAIL**; PostgreSQL nativo **56 comprobaciones PASS / 0 FAIL**, incluidas las carreras de activación y una transacción REPEATABLE READ anterior al sellado, que se rechaza con 40001. Tras corregir GROUP BY de rendiciones: suite global repetida **835 PASS**, específicas **6 PASS / 54 comprobaciones internas**, ensayo PostgreSQL sobre respaldo restaurado **1.091 comprobaciones PASS** y **1.036 comprobaciones adicionales** de integridad/contratos. El detalle y las limitaciones están en [el informe vigente](0058-integral-rehearsal.md); no se presentan las 56 comprobaciones nativas anteriores como repetidas en esta última ejecución.

Regresión de navegador de Reportes en 390, 640, 768, 1024 y 1440 px: sin desbordamientos, IDs duplicados ni errores críticos; modales, tablas y paginación correctos con datos aislados. No fue validación autenticada contra Supabase real. Manifiesto: SQL, 59 migraciones de entrada y 6 fuentes coincidentes. git diff --check correcto.

SHA-256 vigente del SQL local: 57cf8aaf96abf4e1fd0e68cf93a0a74f1b4661dab786b7917f158b16beb0e4b6. Sustituye expresamente la huella anterior tras corregir el GROUP BY de rendiciones al leer vistas filtradas; no cambia cálculos ni permisos. No es una autorización de instalación.

Los escenarios nuevos usan PostgreSQL/PGlite y PostgreSQL nativo aislados con Auth simulado: instalación inerte, identidad/roles/sesiones y 0057 conservados, QA con remesa/recibible/pagos/gasto/liquidación y fuentes applied/reserved, apertura real no cero, clasificación con snapshot, RLS, altas y dependencias reales, reserva noviembre/diciembre, flujo de conductor, cobro parcial, deuda real, liquidación y cobro posterior en 2027 sin duplicación. El ensayo concurrente nativo verifica rechazo por timeout ante escritura aún abierta durante el sellado.

Los escenarios sintéticos no sustituyen la restauración de producción. El resultado posterior sobre el respaldo validado está en [0058-integral-rehearsal.md](0058-integral-rehearsal.md), con apertura cero y el inventario propuesto, todavía sujeto a autorización. No se retiró acceso a ninguna cuenta remota, se configuraron saldos remotos ni se ejecutó una transición en producción.

## Secuencia futura, no ejecutada

1. Congelar altas reales hasta autorización final. Confirmar inventario y clasificación por UUID de todo el grafo, separando estructuras/auditoría y maestros compartidos.
2. Autorizar y obtener backup consistente de datos/esquema/Auth, configuración recuperable y Storage (bytes separados si existen), cifrado fuera de Git. Manifiesto, integridad y restauración aislada verificables.
3. Ensayar 0058, revisiones, retirada de accesos QA por 0051, apertura confirmada y activación en esa copia. Verificar también los historiales y los importes QA antes/después sin alteración.
4. Resolver clasificación pendiente, restricciones de maestros reutilizados, saldos/obligaciones iniciales y aperturas no soportadas. No presentar como “cero” un alcance incompleto.
5. Revisar seguridad, hashes, propietarios/ACL/search_path, dependencias y firmas de las funciones delegadas, permisos de las nuevas RPC y esquema elara_scoped no expuesto en Data API. Validar tanto roles administrativo como Superadministrador y conductor real.
6. Nueva autorización expresa para migración individual/transaccional, preparación/apertura, retirada de acceso, activación y frontend, con secuencia de publicación coordinada. No db push genérico. No activar operaciones 0057 ni publicar callback/Edge pendientes.
7. Preflight fresco y copia final que incluya deltas. Aplicar solo componentes aprobados en ventana controlada; revisar y sellar una sola vez con evidencia de backup/recuperación y aceptación.
8. Validar aplicación publicada autenticada, saldos y pendientes reales, agenda, fuentes de efectivo, Reportes y ausencia de contribución QA. Solo entonces registrar reservas reales de diciembre durante noviembre.
9. Ante COMMIT incierto, consultar estado antes de reintentar. Ante fallo, detener operaciones; restauración autorizada ensayada sin perder actividad real nueva. No rollback automático ni limpieza histórica.

Ningún punto de esta secuencia autoriza por sí mismo cambios remotos.

## Respaldo verificado y apertura confirmada — 22 de noviembre

El propietario confirma apertura real de **0,00 EUR en todas las cajas**, sin fondos iniciales a trasladar. Queda descartada para esta apertura la necesidad de un contrato adicional para importes no cero. Esto no altera la clasificación QA ni autoriza su activación.

Se obtuvo y restauró satisfactoriamente una copia PostgreSQL real, cifrada fuera del repositorio: **116 tablas, 1.019 restricciones y metadatos coincidentes**. Véase [evidencia y límites de recuperación](0058-backup-validation.md). Esta comprobación sustituye únicamente el pendiente de respaldo/restauración; no ejecuta el ensayo de la transición QA/real sobre la copia ni autoriza instalar 0058. Antes de una operación futura se debe revisar la vigencia del corte y sus posibles deltas.
