# 0065 — Registro documental con vínculos administrativos

Preparación exclusivamente local. No instalada ni publicada. No se consultó ni modificó producción durante esta intervención.

## Cambio acotado

`20261204110000_0065_vehicle_document_active_links.sql` modifica únicamente el cuerpo de `public.admin_register_vehicle_document(uuid,uuid,text,text,date,date,text,text,uuid,text)`. Conserva firma, retorno, OID, propietario, SECURITY DEFINER, search_path y ACL. No contiene GRANT/REVOKE ni cambios de RLS, índices, tablas, Auth o roles.

- Conserva `require_admin_user`, ámbito REAL, normalización, tipos aplicables, vehículo activo, estados, reemplazo explícito por UUID y motivo, historial, validación, recibo inmutable y las dos auditorías de reemplazo/registro.
- Los vínculos administrativos activos ya no bloquean por sí mismos. No se cierran ni se crean vínculos u ocupaciones al registrar documentos.
- Bloquea cualquier ocupación no liberada del vehículo, aun si una asignación presenta un estado inconsistente.
- Conserva el bloqueo por asignación sin finalizar `pending_acceptance`, `accepted` o `reassignment_required`; añade comprobación defensiva del servicio `in_progress` para asignaciones sin finalizar.
- Emisión opcional, vencimiento obligatorio cuando lo exige el tipo para un documento vigente, referencia opcional. Vencimiento inclusivo evaluado en día UTC, alineado con 0064; no se inventan fechas ni se cambia el catálogo documental.
- El documento pendiente anterior sin vencimiento conserva sus valores originales, queda históricamente reemplazado por metadatos y apunta al nuevo UUID. Solo queda un documento actual por tipo.
- `vehicle_is_assignable`, asignación, aceptación, inicio, ocupación exclusiva, lógica financiera y contratos 0063/0064 no se modifican.

La aplicación registra la declaración administrativa y sus metadatos; no autentica por sí misma una resolución externa. El administrador debe contrastar concesión y fechas con el documento real. No se ha registrado ni validado la autorización real de VEH-0011 en estas pruebas.

## Concurrencia

Después de autorizar al administrador, la RPC toma `elara_private.vehicle_operation_gate()` antes de recibos, bloqueos de tablas y filas. Es el advisory lock transaccional `(630063,1)` ya utilizado por 0063 para vincular, asignar, aceptar e iniciar. No se amplían privilegios para llamarlo.

Se exige READ COMMITTED, como el resto del circuito de 0063. Las consultas de estado después de esperar observan el commit del competidor; REPEATABLE READ y SERIALIZABLE se rechazan con `0A000`, evitando snapshots anteriores. El bloqueo se libera en COMMIT/ROLLBACK. Se conservan el bloqueo SHARE sobre asignaciones y FOR UPDATE del vehículo/documento. No se modifica la función compartida.

Referencias: [bloqueos de PostgreSQL 17](https://www.postgresql.org/docs/17/explicit-locking.html), [aislamiento transaccional](https://www.postgresql.org/docs/17/transaction-iso.html). La garantía de este circuito se verifica además entre backends independientes.

Pruebas nativas usan dos conexiones independientes y comprueban `pg_blocking_pids`, no solo promesas concurrentes: recibo idéntico, reemplazo competidor, inicio ganador, documento ganador que deja estado pendiente y bloquea la cadena asignar/aceptar/iniciar, y vínculo administrativo concurrente. Las operaciones financieras del fixture se separan de los snapshots del registro documental.

La serialización es global para el circuito de vehículos, igual que en 0063; puede añadir espera. No protege escrituras privilegiadas arbitrarias que eludan los contratos. No existe autorización para emplearlas en producción.

## Frontend

Solo se adapta la acción `document` en `catalog-admin.js` y estilos limitados a `.vehicle-document-modal`:

- Traducción específica de bloqueos por ocupación, servicio, fechas, tipo y reemplazo. Un error desconocido conserva el mensaje seguro existente.
- Rechazo explícito del servidor: conserva campos y permite corregir con un nuevo recibo; no se anuncia éxito.
- Respuesta incierta: conserva recibo/payload, bloquea edición/cierre inseguro y permite reintento idempotente o comprobación de lectura. Una lectura de reconciliación no certifica por sí sola el éxito de la escritura.
- Solo tras confirmación RPC y lectura satisfactoria del catálogo, el formulario entrega su propiedad modal a la ficha: se limpian contenido/manejadores y se abre una única ficha por UUID. Si falla la recarga, se reintenta solo lectura.
- Scope de sesión/rol/navegación, prevención de doble envío, scroll, bloqueo del fondo, foco y Escape conservados. No se altera el diseño de otros módulos.

## Reproducir

Configurar `ELARA_PGLITE_ROOT` con el runtime aislado de PGlite/linkedom. Para la suite global configurar también `ELARA_SUPABASE_SDK_FILE` con el SDK público offline fijado por los tests.

```powershell
node scripts/build-vehicle-document-0065.cjs
node --test tests/vehicle-document-0065.test.cjs tests/vehicle-document-presentation.test.cjs
node tests/vehicles-presentation.visual.cjs
node --test --test-concurrency=2 tests/*.test.cjs
git diff --check
```

El generador reproduce SQL/rollback desde el esquema versionado 0064, nunca desde una URL remota. Los tests comprueban igualdad exacta del resultado.

Para concurrencia nativa usar exclusivamente un PostgreSQL 17 desechable publicado en `127.0.0.1:54435`, usuario `postgres`, contraseña de fixture `isolated-0065-only`, y ejecutar `node tests/vehicle-document-0065.local.cjs`. No admite una URL de producción; crea/elimina solo su base `elara_0065_<uuid>`. Retirar el contenedor dedicado al finalizar. Los cambios de roles/fixtures de las pruebas se limitan a ese PostgreSQL aislado.

## Instalación futura y recuperación

Requiere autorización posterior. No ejecutar automáticamente:

1. Verificar SHA-256, 0063/0064 instaladas, digest exacto de dependencia, ACL reconciliados, REAL activo/0057 desactivada, inventario operativo, respaldo fresco cifrado/restaurable y ausencia de ocupaciones activas.
2. Conexión administrativa autorizada y TLS verify-full. Ejecutar SQL y registro `20261204110000` en una única transacción; si el instalador controla la transacción, retirar únicamente BEGIN/COMMIT exteriores del archivo. Mantener el gate y bloqueos hasta terminar la verificación.
3. Comparar antes/después: solo cuerpo de esta RPC; firma/OID/ACL, resto de funciones, RLS/triggers/índices, datos, auditorías, vínculos, QA/REAL y finanzas intactos. Verificar predicados operativos y vencimientos sin crear registros reales. COMMIT únicamente si todo coincide; si no, ROLLBACK y detenerse.
4. Publicar frontend coordinado después de verificar instalación. Un 23514 no sustituye la comprobación específica; validar autenticadamente sin registrar documentos reales como prueba automática.
5. Error previo al COMMIT: ROLLBACK. Respuesta incierta: leer estado e historial antes de cualquier reintento.
6. Después del COMMIT, solo con autorización y operación quiescente, `0065-vehicle-document.rollback.sql` exige el digest exacto de 0065 y ausencia de ocupaciones, toma el mismo gate/bloqueos y repone el cuerpo anterior. No borra documentos, vínculos, auditorías ni registro de migración, ni revierte 0064. Coordinar frontend anterior y registrar la recuperación conforme al procedimiento de migraciones. No ejecutarla automáticamente.

## Riesgos residuales

No se automatiza la comprobación legal externa. Los documentos reales y sus fechas deben revisarse administrativamente. El contrato sigue bloqueando actualizaciones cuando hay asignaciones protegidas, aunque el vehículo no haya iniciado servicio. El nuevo requisito de READ COMMITTED debe respetarse en consumidores administrativos externos. Validación autenticada y eventual instalación/publicación pendientes de autorización.

## Resultado local — 04/12/2026

- SHA-256 de 0065: `8fb6e9b6681e3329e426f722cd30ffada8e4b8095ca70cefcbcacc6a17e5423d`.
- PostgreSQL/PGlite: 9/9; PostgreSQL 17 nativo: 15/15, incluidas sesiones independientes y reversión final con digest de protección.
- DOM documental: 12/12; navegador: 390, 640, 768, 1024 y 1440 px, 900/520 px de altura, scroll completo, foco, Tab/Shift+Tab, Escape y regresiones de ficha/alta/vinculación.
- Suite global: primera ejecución 999 PASS / 1 FAIL de 1.000 casos. Falló exclusivamente el adaptador DOM simplificado antiguo, que no implementaba classList/atributos ARIA. Tras adaptar esas dos capacidades sin cambiar sus aserciones, el archivo completo repitió 88 PASS / 0 FAIL. Cobertura consolidada del estado final: 1.000 casos validados; no se presenta esa cifra como una segunda ejecución global completa.
- `git diff --check` correcto. Diez archivos ajenos conservados por SHA-256; HEAD permanece `7eb783f908aa165aee9672eaa36f7a80cae43d0f`.
- Ninguna conexión a producción ni escritura remota. Sin commit, push o deploy; sin alterar la autorización real, los vínculos o SRV-000017.
- Dictamen local: APTO para revisión y posterior solicitud de instalación/publicación. Detenerse aquí.
