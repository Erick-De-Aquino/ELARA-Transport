# 0058 — Frontend y transición de diciembre preparados

Estado local del 24/11/2026. **APTO técnicamente para solicitar las autorizaciones de ejecución.** No se ha conectado a producción ni ejecutado apertura, activación, migración, publicación o cambio de usuarios en esta intervención.

## Frontend y artefacto

Se conservan los tres cambios funcionales locales ya validados de 0058: `src/js/supabase.js` confirma el contrato y rechaza estado inerte/fallos de autorización; `src/js/operational-data.js` coordina contexto, sesión y lecturas y utiliza la clasificación/RLS del servidor cuando REAL está activo; `src/js/reports.js` permite seleccionar los ejercicios calendario 2026 y 2027 con fechas Europe/Madrid. No se modificaron estos archivos ni sus hashes en esta intervención. No se añadieron restricciones temporales ni funcionalidades para precargar noviembre.

Dashboard, Servicios, Clientes, Conductores, Vehículos, Caja, Cuentas por cobrar, Gastos, Liquidaciones y Reportes mantienen los contratos existentes. El aislamiento efectivo depende de 0058/RLS y de sus RPC y vistas filtradas, no de etiquetas o nombres QA del navegador. El frontend nuevo bloquea las consultas operativas mientras el contexto 0058 siga inerte; no publicarlo anticipadamente esperando que continúe la consulta normal.

Artefacto preparado: **dist/pages-december-20261201**, 57 archivos. Segunda construcción independiente: **dist/pages-december-20261201-repro**, mismos bytes y hash agregado:

`4853bccd00dd8525b40346b524e35e03d0963316335df332f2c4bcd6b6a0e9c6`

Manifiestos externos a los directorios públicos: `dist/pages-december-20261201.manifest.json` y su equivalente de reproducción. La lista explícita del empaquetador excluye docs, respaldos, manifiestos internos, pruebas, SQL, Edge, credenciales y callback administrativo pendiente. Los archivos públicos coinciden con las fuentes actuales; verificación de recursos, sintaxis y patrones de secretos privilegiados correcta.

HEAD sigue en `73068fc7d4ff6044dad4716ac349fcf47c80062c`, main. **Ese commit no contiene los cambios locales 0058**; el campo source_commit del manifiesto identifica la base, no una revisión publicable completa. Antes de CI será necesario autorizar, revisar y guardar los cambios necesarios en Git. No se hizo commit ni push.

Reproducir en un directorio nuevo (el constructor no sobrescribe):

```text
node scripts/package-pages.cjs build dist/pages-december-recheck
node scripts/package-pages.cjs verify dist/pages-december-recheck
```

CI debe construir desde el futuro commit autorizado limpio con los comandos normales build/verify y subir exclusivamente `dist/pages`. El workflow existente ya realiza esto. No subir la carpeta dist completa ni ejecutar un segundo despliegue manual.

El paquete publicado anterior permanece intacto: sus 57 entradas y hash agregado siguen siendo `517a20e49c6096bf33ab5e7c0d037fedc4534bf2944694e74dc1b90c47df881d`. Su manifest antiguo fija el JSON de empaquetado con LF y el checkout actual lo tiene con CRLF; por ello verify antiguo acusa config_sha256 diferente, aunque las 57 entradas son idénticas. No se alteró ni regeneró ese manifiesto. Esto no afecta a las dos nuevas construcciones, verificadas con su configuración actual.

## Validaciones

- **836 casos correctos en conjunto**: 813 con las lecturas de fuentes redirigidas al artefacto y 23 del callback administrativo de desarrollo ejecutados separadamente sobre sus fuentes locales. El lanzamiento inicial de la suite fuente pasó 801 casos y no pudo cargar dos archivos por faltar la variable del SDK; ambos callbacks pasaron después (35 casos) con el SDK local fijado. La ejecución global sobre el paquete pasó 813 casos y no pudo cargar únicamente el archivo de pruebas del callback administrativo, precisamente porque sus dos recursos están excluidos. No se presenta ninguna de esas invocaciones iniciales como un run íntegro verde: las repeticiones cubren los casos ausentes, sin fallos funcionales pendientes. Evidencia: temp/december-global-tests.log, temp/december-artifact-global-tests.log y temp/december-relevant-tests.log. Sin Auth real.
- 54 pruebas específicas correctas: contexto 0058 inerte/activo, errores sin fallback inseguro, respuestas tardías, sesiones/contextos, periodos Madrid, contratos de Servicios y callbacks aislados. Incluyen 54 comprobaciones internas del harness PostgreSQL existente y comprobaciones adicionales de programación para enero de 2027 como REAL, conservando saldo.
- Se añadió una regresión del frontend en `tests/services-admin.test.cjs` y se amplió `tests/operation-scope-0058.test.cjs`. Solo pruebas; ninguna lógica de negocio nueva.
- El ensayo restaurado nativo ya documentado sigue siendo la evidencia de apertura cero, conservación de QA y continuidad de obligaciones; no se repitió el ensayo integral ni se presentan sus resultados como nuevos.
- Prueba Chrome del artefacto servido en localhost bajo /ELARA-Transport/: 16 módulos presentes, login visible, cero excepciones y cero peticiones al backend; recursos admitidos HTTP 200 y ambos recursos del callback administrativo HTTP 404. HTTPS externos interceptados, SDK/Chart locales conocidos. No demuestra sesión real autenticada ni disponibilidad futura del CDN.
- Dos builds idénticos, seis pruebas de empaquetado correctas y git diff --check sin errores (aviso de normalización CRLF de una prueba). 66 huellas aprobadas de 0058 conservadas.

La decisión de no registrar actividad en noviembre es operativa. Se conserva la capacidad de programar en diciembre servicios para enero de 2027. Los periodos de reportes no constituyen nuevos cálculos fiscales. Cobros/pagos conservan sus fechas, las obligaciones siguen siendo las mismas y la caja no se reinicia en enero.

## Secuencia mínima del 1 de diciembre

1. Antes de la ventana, con autorización separada: guardar el checkout completo necesario, fijar commit y hash del paquete y conservar recuperación del frontend actual. No permitir que un push a main publique anticipadamente. Mantener las operaciones financieras detenidas durante la transición; no añadir controles especiales al producto.
2. Inmediatamente antes de escribir, obtener el respaldo actualizado consistente y verificar su integridad según el procedimiento existente. Conservar el principal ya restaurado; segundo externo sigue pospuesto. Revalidar por lecturas proyecto/TLS/postgres, hashes, estado 0058, 0057 apagada, identidades, retirada QA, clasificación y snapshot de la central activa.
3. **No antes de 30/11/2026 23:00 UTC**, equivalente a **01/12/2026 00:00 Europe/Madrid**: con autorización expresa de apertura y su efecto sobre QA, invocar `admin_prepare_operation_opening` una sola vez, nombre aprobado, moneda EUR, importe exactamente 0,00 y esa fecha efectiva. El contrato actual rechaza fechas futuras. Referenciar central QA activa `a691b06b-44cb-42af-9608-606a1f0450f0` y digest recién verificado; no usar el UUID de la central QA antigua ya suspendida.
4. En la misma transacción: el contrato suspende esa central QA, crea una única central REAL y devuelve su UUID. Revisar de nuevo como QA el digest actualizado de la central suspendida mediante `admin_review_operation_origin`. Verificar apertura única/recibo/saldo cero, 12 cajas QA conservadas, clasificación esperada **399 QA / 3 REAL / 0 pendientes**, historias y auditoría coherentes; COMMIT. Sin movimientos compensatorios, traslados de saldos, reservas ni deudas.
5. Verificar mediante lecturas. Con autorización separada, ejecutar `elara_private.activate_operation_scope` en su propia transacción y verificar RLS, consultas/RPC de los diez módulos, exclusión QA, saldo REAL cero, protegidos y 0057 apagada. No crear fixtures ni servicios reales para probar.
6. Solo después de confirmar activación: publicar el commit y paquete autorizados mediante el workflow existente de Pages. Verificar SHA del run, build, paquete, deploy, HTTPS, recursos y exclusión del callback. Si hay caché antigua, recargar la aplicación y comprobar el frontend nuevo antes de operar.
7. Validación autenticada por el propietario: login, roles, navegación, diez módulos vacíos donde corresponde y central REAL a cero. Solo al confirmar la transición comenzar a registrar operaciones reales y servicios futuros habituales.

## Interrupción y recuperación

Antes del COMMIT, abortar la transacción ante discrepancias. Ante COMMIT incierto, consultar recibo, UUID y clasificación; no reintentar automáticamente. Una apertura confirmada no se deshace con rollback de la activación posterior. No existe contrato autorizado de desactivación después de sellar REAL: no cambiar enabled manualmente. Ante fallo crítico posterior, detener operaciones y acordar recuperación con respaldo/deltas; republicar frontend anterior no revierte SQL ni garantiza compatibilidad con REAL activo.

**No se identifican bloqueos técnicos nuevos.** Quedan las autorizaciones de Git/publicación y de cada escritura, la ventana temporal de diciembre, respaldo actualizado y validación autenticada final. No se promete reversión automática ni se activa ninguna operación administrativa 0057.
