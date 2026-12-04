# 0066 corregida — intento transaccional detenido y revertido

**Dictamen: BLOQUEADO.** Intervención del 4 de diciembre de 2026. No hay instalación parcial: 0066 sigue ausente y el frontend no se publicó.

## Resultado y causa

El controlador local ejecutó exclusivamente el SQL autorizado dentro de una transacción. La verificación anterior a COMMIT rechazó `FUNCTION_CONTRACT_prepare_service_financial`; se confirmó ROLLBACK y **no se envió COMMIT**. No hubo reintentos, modificaciones del SQL ni ampliaciones de permisos para superar el error.

La referencia de ACL del verificador temporal procedía de la fixture local:

| Función | ACL previa de producción | ACL de la fixture |
|---|---|---|
| `prepare_service_financial()` | `postgres`: EXECUTE; `service_role`: EXECUTE | `postgres`: EXECUTE |
| `recalculate_service_financial(uuid)` | `postgres`: EXECUTE; `service_role`: EXECUTE | Coincidente |

El propietario era `postgres` en ambos casos. La única diferencia entre la función previa de producción y la previa de la fixture era `acl`; el SQL usa `CREATE OR REPLACE`, que conserva los permisos existentes. La comprobación exigía equivocadamente la ACL de la fixture para la función reemplazada. Esa referencia debía reconciliarse en preflight contra los permisos reales, antes del intento. No se diagnostica aquí un defecto funcional del SQL aprobado ni se propone revocar el permiso existente para hacer pasar el verificador.

La reconciliación posterior, realizada exclusivamente mediante lecturas, confirmó igualdad exacta de tablas y sus hashes, funciones y ACL, estructura/RLS/triggers/vistas, índices e historial respecto a la evidencia capturada antes del intento. No existe registro `20261204154059`, ni las tres tablas privadas de 0066, ni sus seis columnas nuevas. No se reintentó instalar después de esta confirmación.

## Preflight ejecutado

- Proyecto `pfdvehcyauoncxeolcjc`, rol y sesión `postgres`, base `postgres`, servidor PostgreSQL 17.6.
- TLS `verify-full`: CA comprobada por SHA-256 contra la evidencia original, certificado válido, hostname y autorización del canal verificados. Las consultas de preflight se ejecutaron en transacción de solo lectura.
- 0063, 0064 y 0065 registradas y sus SQL contrastados con el historial. 0066 ausente antes del intento y sin migraciones posteriores inesperadas.
- SQL generado contra las definiciones actuales de producción idéntico byte a byte al aprobado. Reconciliados los contratos anteriores de 0065 y la estructura existente; la divergencia entre la ACL de producción y la expectativa de la fixture para la función reemplazada no quedó correctamente incorporada al verificador de 0066.
- Inventario: 121 tablas en el respaldo y 340 funciones de aplicación. El controlador transaccional protegió y comparó las 81 tablas de `public`/`elara_private`, además del historial de migraciones.
- SRV-000017 cancelado; SRV-000018 y SRV-000019 completados operativamente, con precio draft y cero pagos. No se atribuyó devengo a sus marcas operativas.
- Tres cajas REAL, las tres con saldo `0.00 EUR`. VEH-0011 conserva sus dos vínculos administrativos. Se conservaron todos los precios, pagos, liquidaciones, cuentas por cobrar, auditoría, Auth y roles comparados.
- Rama local `main`; HEAD y `origin/main` comprobados en `3e9b6e572d9beb38331a7370d8ec55c0db803f4b`; índice Git inicialmente vacío. No se descartaron cambios locales.
- No se preparó un commit. La detección automática de material sensible marcó el literal sintético `sb_secret_ISOLATED_TEST_SENTINEL` de una prueba negativa de empaquetado; es un centinela de test, no una credencial. No se incluyeron archivos privados, respaldos o evidencias en Git.

## Respaldo fresco validado

Archivo generado el **4 de diciembre de 2026 a las 22:50:05 CET**, desde un snapshot exportado de solo lectura. Validación finalizada a las 22:50:44 CET.

- `pg_dump` PostgreSQL 17, TLS `verify-full`, código real de salida **0**.
- Archivo custom original: **2.693.609 bytes**; archivo cifrado final: **2.693.830 bytes**.
- SHA-256 del archivo descifrado: `8292989b0b5b77ede0e2dc59273458a4e262239bbb42149fd496f95b313e0657`.
- SHA-256 del archivo cifrado final: `62b8cff8f591b2aedca865f4fae178cf85a2ce64bb1fea5eb99bb97b30977661`.
- Ubicación privada: `C:\Users\erick\AppData\Local\ELARA\Backups\0066-fresh-2026-12-04T21-50-21-417Z\database.dump.dpapi`.
- Cifrado y descifrado comprobados con DPAPI `CurrentUser`; carpeta protegida con ACL para el usuario y SYSTEM. La recuperación depende del perfil Windows y de sus claves DPAPI: copiar solo el archivo cifrado a otro perfil o equipo no garantiza poder descifrarlo. Debe preservarse el material de recuperación de ese perfil conforme al procedimiento del propietario.
- Restauración comprobada en PostgreSQL aislado **sin red y sin puertos**, con datos en almacenamiento temporal. El contenedor de restauración se retiró al terminar.
- Coincidencia de hashes y recuentos en **121 tablas**, **1.040 restricciones**, **340 funciones** con propietarios/ACL, **244 índices**, RLS, permisos, triggers y vistas. Se verificaron 11 equivalencias exactas entre ACL omitida y ACL predeterminada del propietario; no se ignoraron diferencias arbitrarias.
- La exportación de roles no contenía hashes de contraseñas y también quedó cifrada. No se utilizaron respaldos anteriores como sustitutos de este respaldo.

## SQL, contratos y validaciones

- Archivo autorizado: `supabase/migrations/20261204154059_0066_service_total_pricing.sql`.
- Versión prevista: `20261204154059`; **no instalada ni registrada** al finalizar.
- SHA-256 sin cambios: **`6bb30b5a64aa39d1d07e72f9773100e16e321fbf1216e786af4435f974edfc0f`**.
- Se conserva la validación local previa: 1024 pruebas globales, 24 específicas y 18 escenarios nativos PostgreSQL 17.12, todos satisfactorios, y responsive en cinco anchos. No se sustituyeron por pruebas con servicios reales.
- Se ensayó adicionalmente el controlador temporal sobre PostgreSQL local: comparación de 12 funciones nuevas/reemplazadas, conservación de 338 funciones ajenas y 81 tablas, estado fiscal inicial del 10 %, tablas privadas con RLS/ACL, históricos intactos y ROLLBACK confirmado. Ese ensayo no reproducía la ACL distinta de producción descrita arriba.
- La revisión fiscal documentada, selección de IVA por devengo, bloqueo por falta de evidencia/cobertura, tratamiento restringido de anticipos, redondeo e idempotencia siguen respaldados por los ensayos locales. No se declaran instalados ni validados mediante mutaciones en producción.
- La reconciliación de ROLLBACK confirmó contratos financieros y aislamiento QA/REAL sin cambios. No se llamó a RPCs de negocio, no se crearon servicios de prueba ni se finalizaron precios reales.

## Publicación y recuperación

No se ejecutó una nueva suite global de publicación tras el fallo del backend, no se creó commit, no hubo push y no se lanzó ni reintentó un workflow. GitHub Pages permanece en la versión publicada anterior; no se atribuye un despliegue nuevo ni una comparación de recursos públicos a esta intervención. El paquete local anterior conserva su validación, pero no se publicó.

Antes de COMMIT se aplicó la recuperación prevista: ROLLBACK y comprobación del estado real. No se restauró el respaldo sobre producción ni se alteraron operaciones reales. Para una futura intervención debe reconciliarse el verificador con la ACL previa real, conservando el permiso legítimo de `service_role`, ensayar esa situación y obtener un nuevo preflight y respaldo suficientemente recientes. Esta intervención termina aquí, sin reintento automático.

Evidencias privadas o seguras locales, todas excluidas de Git: `temp/0066-production-preflight-safe.json`, `temp/0066-fresh-backup-safe.json`, `temp/0066-controller-rehearsal-safe.json`, `temp/0066-production-installation-safe.json`, `temp/0066-rejected-contract-diagnostic-safe.json`, `temp/0066-production-rollback-reconcile-safe.json` y evidencias completas cifradas DPAPI. No se publican datos personales ni credenciales.
