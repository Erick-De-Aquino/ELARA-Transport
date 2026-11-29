# 0061 — Caja automática en nuevas altas REAL de conductor

Preparación exclusivamente local. No se ha conectado este ejecutor de pruebas a
producción, instalado 0061 remotamente ni provisionado las cajas de Erick o Roner.
Los cambios visuales previos permanecen intactos.

## Alcance y política

La migración `0061_driver_cash_account_on_create.sql` modifica únicamente los
cuerpos de `public.admin_create_driver` (0048) y
`public.admin_create_driver_for_existing_person` (0059). Conserva sus firmas,
respuestas, OID, propietarios, permisos y validaciones originales. No crea
funciones públicas adicionales, grants, tablas, políticas ni triggers.

En la rama de creación nueva, si REAL está activo, comprueba la clasificación
REAL del conductor e invoca `public.provision_driver_cash_account(driver_id)`.
Comprueba después la caja activa driver, EUR y apertura cero. No sustituye al
provisionador ni introduce INSERT alternativos sobre cajas.

La política comprende los tipos `internal_driver` y `external_collaborator`
activos admitidos por el alta actual. El circuito del portal financiero exige
caja activa para su resumen sin distinguir esos tipos. No se inventa un campo
«requiere caja» ni se cambia el modelo de cobros o liquidaciones. Si se define
un modelo futuro sin caja, su elegibilidad y el resumen deberán revisarse juntos.

Con REAL desactivado, 0048 mantiene su comportamiento anterior sin provisión
automática y 0058 clasifica las nuevas filas como pendientes. 0059 conserva su
rechazo de altas fuera de REAL. Los históricos QA no se reclasifican ni reparan.

## Atomicidad, idempotencia y autorización

Conductor y caja forman parte de la misma transacción de la RPC. Cualquier error
de provisión, postcondición, auditoría o constraint revierte todos los cambios de
esa alta, incluida la persona nueva cuando corresponda. No se captura el error
para confirmar un conductor incompleto.

Se reutilizan los bloqueos de solicitudes 0048, los de identidad de 0059, el
bloqueo por conductor del provisionador y el índice único existente de caja
driver activa. Una caja activa se reutiliza; una cerrada/suspendida exige revisión.
La garantía es como máximo una caja activa, sin eliminar sus históricos.

La llamada está fuera de las ramas de retorno de recibos históricos. Una
solicitud anterior que creó un conductor sin caja sigue sin provisionarla. No
hay backfill al instalar ni al abrir la ficha, iniciar sesión o cambiar de rol.

0048 mantiene autorización administrativa; 0059 conserva Superadministrador y
sesión Auth válida. No se amplían privilegios ni se desactiva RLS. El resumen
financiero conserva su RPC de lectura; no se concede SELECT directo al conductor
sobre cajas. Las invitaciones Auth y la vinculación 0051 permanecen separadas y
sin modificaciones. Una transacción SQL no vuelve atómico el envío de correos.

Las únicas adiciones funcionales esperadas en un alta REAL son su caja, su
clasificación y auditoría de provisión, además de los registros habituales del
alta. No se insertan pagos, movimientos, rendiciones ni servicios. Los saldos y
filas de la central y del histórico QA permanecen iguales.

## Validación reproducible

- `tests/driver-cash-auto-0061.test.cjs`: PGlite aislado, con
  `ELARA_PGLITE_ROOT` apuntando al runtime local de pruebas existente.
- `tests/driver-cash-auto-0061.local.cjs`: PostgreSQL independiente en
  `127.0.0.1:54431`, base aleatoria `elara_0061_*`, sin URLs configurables ni
  fallback remoto. El ejecutor elimina únicamente su base aleatoria al terminar.
  La contraseña literal pertenece exclusivamente al servidor desechable.
- Ambos comparten `tests/driver-cash-auto-0061-harness.cjs`. Se utiliza SQL real,
  no respuestas exitosas simuladas del provisionador. Los fallos se inyectan
  solo en triggers del fixture local.

Se comprueban ambas altas, tipos interno/externo, apertura y saldo cero, recibos
repetidos y anteriores a 0061, cuentas activas y cerradas, rollback ante fallos de
caja/auditoría, autorización/RLS, resumen del portal y aislamiento QA/REAL. Se
comparan íntegramente tablas antes y después de instalar, metadatos y todas las
funciones: solo cambian los dos cuerpos autorizados. Las filas históricas se
comparan por contenido, además de los contadores de registros.

Las pruebas nativas observan espera efectiva entre backends independientes:
solicitud nueva repetida, solicitud repetida sobre persona existente y dos
solicitudes distintas sobre la misma persona. Tras el COMMIT verifican una caja
activa y una auditoría de provisión por alta exitosa. Se ejecuta además la suite
global, que incluye el adaptador y los submits del formulario actual sin cambiar
su payload ni la respuesta del contrato.

Resultado local del 29/11/2026:

- 12 pruebas de 0061 correctas en PGlite, incluidas en la suite global.
- 15 comprobaciones nativas PostgreSQL correctas, incluidas tres carreras con
  espera de bloqueo observada entre backends independientes.
- Suite global: **870 PASS / 0 FAIL**, sin omitidas ni canceladas.
- Sintaxis de los tres archivos de pruebas y `git diff --check` correctos;
  también se revisaron los archivos nuevos mediante `git diff --no-index --check`.
- Base aleatoria de pruebas retirada y contenedor desechable detenido al finalizar.
  Sin conexiones del ejecutor a producción, provisiones reales, commit, push o deploy.

SHA-256 de los artefactos revisados:

- Migración: `fe01ba258fb2beb7f9064bdf7f3a3d97c072de462fd388e153561ecb357f99ff`.
- Reversión: `5ea6dbae27ff64139060695740c414af376c9624eabd9fb855d01c1190d1a9b0`.

## Instalación futura, sujeta a autorización

1. Confirmar proyecto, TLS verify-full, rol instalador, copia recuperable y
   versiones vigentes hasta 0060. Revisar cambios locales y los SHA-256 de los
   artefactos. No aplicar todas las migraciones pendientes indiscriminadamente.
2. Comparar en lectura los tres contratos de dependencia, firmas, propietario,
   ACL, RLS, índice único y guardas 0058. La migración fija hashes de los cuerpos
   previos y aborta ante discrepancias. No edita esas dependencias para eludirlas.
3. Instalar exclusivamente 0061 con su BEGIN/COMMIT y registro de migración
   correspondiente al procedimiento aprobado. La instalación no ejecuta altas
   ni provisiones y no activa REAL o 0057.
4. Verificar posteriormente definiciones, permisos y conservación de datos por
   lecturas. No generar conductores ni movimientos ficticios en producción.

Si falla antes del COMMIT, ROLLBACK deja las definiciones anteriores. Ante una
respuesta incierta, consultar definiciones e historial antes de repetir DDL.

Para un defecto confirmado tras instalar, el artefacto separado
`0061-driver-cash-account.rollback.sql` restaura solo los dos cuerpos anteriores
en una transacción, verificando primero los hashes de 0061. Requiere autorización
propia antes de ejecutarse en producción y coordinación con altas en curso.
Nunca elimina cajas, conductores, auditorías ni movimientos posteriores. El
registro de reversión se debe conciliar con el procedimiento de migraciones;
no borrar historial ni ejecutar una reversión automática ante incertidumbre.

## Regularización separada de Erick y Roner

La instalación y las repeticiones de sus recibos históricos no crearán cajas.
Continúan pendientes:

- Erick / DRV-0012: `0f61608a-38cc-47f3-9109-d82dbca020ef`.
- Roner / DRV-0013: `be5d5819-0186-47ba-81ab-c18eea9a8589`.

La autorización ya concedida se limita a una llamada del provisionador para cada
UUID, en una transacción administrativa válida. Antes: revalidar proyecto,
TLS verify-full, sesión legítima vigente, identidad/roles/vínculos, origen REAL,
ausencia de caja incompatible, central EUR cero, 12 cajas QA y 0057 desactivada.
Antes de COMMIT: comprobar las dos cajas únicas activas REAL, EUR cero, auditorías
coherentes y ausencia de cambios en movimientos, central, QA, Auth y roles. Si
falla, ROLLBACK. Ante incertidumbre, consultar cajas y auditoría sin repetir
automáticamente. Después, lecturas de verificación y comprobación del portal con
las sesiones legítimas de sus propietarios, sin suplantarlas.

No se ejecuta ese procedimiento en esta intervención.

## Riesgos residuales

La instalación remota requiere un nuevo preflight: la prueba local no certifica
el estado futuro de producción. Bloqueos y timeouts pueden rechazar un alta;
debe reintentarse con su misma solicitud tras consultar el resultado. Una caja
cerrada no se reabre automáticamente. El provisionador sigue limitado a EUR;
esta migración no introduce multimoneda. Los perfiles históricos pendientes
requieren su procedimiento separado y no cambian por instalar 0061.

**Dictamen: APTO para solicitar autorización de instalación individual de 0061.**
La instalación remota y la regularización de Erick/Roner no se han ejecutado.

Actualización posterior: instalación individual autorizada completada el
29/11/2026, versión `20261129006100`. La provisión de Erick/Roner quedó bloqueada
sin ejecutarse por falta de un ejecutor de aplicación autenticado en la conexión
SQL. Resultado y evidencias en [0061-installation-result.md](0061-installation-result.md).
