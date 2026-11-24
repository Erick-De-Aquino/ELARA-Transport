# Respaldo previo a 0058 — 22 de noviembre de 2026

Vigencia posterior: el [preflight de las 12:24 UTC](0058-final-preflight.md) no detectó diferencias en las 116 tablas ni en los metadatos comparados. La segunda copia cifrada independiente no está creada ni probada. El propietario la ha POSPUESTO expresamente; no bloquea el ensayo ni constituye una nueva condición para solicitar instalación. El respaldo principal depende de DPAPI y del perfil Windows original.

**Dictamen: APTO respecto al respaldo PostgreSQL previo a la instalación controlada de 0058.** No constituye autorización de instalación ni valida todavía la transición QA/real sobre la copia. No se instaló 0058 ni se reclasificaron datos.

El propietario confirma aperturas reales de **0,00 EUR en todas las cajas**. No hay fondos iniciales que trasladar ni se necesita ahora el contrato adicional de aperturas no cero. Los importes QA conservados abajo no son aperturas reales.

## Copia obtenida

- Proyecto fijado: `pfdvehcyauoncxeolcjc`; 0057 presente y 0058 ausente.
- Corte documentado: **2026-11-22 11:58:50 UTC**; exportación completada a las **11:59:51 UTC**.
- Session pooler 5432; certificado aprobado `prod-ca-2021.crt`; TLS con `verify-full` en libpq y validación de cadena y nombre en el cliente de comparación.
- Transacción coordinadora `REPEATABLE READ READ ONLY`, snapshot exportado e importado por `pg_dump --snapshot`. Todas las conexiones remotas propias obligaron `default_transaction_read_only=on`, con límites de espera y de consulta. No se ejecutaron funciones administrativas.
- `pg_dump` PostgreSQL 17.6 en formato custom, **sin exclusiones de esquemas o tablas**: estructura, datos, propietarios, ACL, vistas, funciones, RLS, triggers, índices, secuencias e historial de migraciones. Archivo lógico original: **2.341.545 bytes**.
- Exportación adicional `pg_dumpall --roles-only --no-role-passwords`: roles PostgreSQL y membresías, sin contraseñas de conexión. Los roles son objetos del clúster y se exportaron separadamente; la comparación posterior confirmó atributos y membresías coincidentes.
- Incluye todos los datos de `auth`, `public`, `elara_private`, `storage`, `supabase_migrations`, `realtime` y `vault` presentes en la base. Incluye datos Auth necesarios para recuperar las cuentas dentro del proyecto existente. Los secretos de esos registros solo están en los archivos cifrados.
- Storage: **2 buckets y 0 objetos registrados**; tampoco hay cargas multipart registradas. No hubo bytes de documentos que descargar. Esto verifica el catálogo, no posibles objetos huérfanos internos del proveedor.

Ubicación exclusiva fuera de Git, OneDrive y rutas públicas:

`%LOCALAPPDATA%\ELARA\Backups\pre-0058-20261122`

Archivos de datos: `database.dump.dpapi`, `roles.sql.dpapi`, `evidence.json.dpapi`, `comparison-evidence.json.dpapi`. Manifiesto y resultado agregado: `manifest.json`, `restore-result.json`. Se conservaron también los auxiliares de recuperación en esa ubicación. No se escribieron dumps SQL ni archivos de datos descifrados en disco: el descifrado y la entrada a PostgreSQL fueron en memoria.

Cifrado Windows DPAPI **CurrentUser**, con ACL de carpeta limitada al usuario Windows actual y SYSTEM, sin herencia del directorio superior. El informe y Git no contienen filas, contraseñas, tokens ni cadenas de conexión.

SHA-256 del dump cifrado: `9b2616eeeefb340c491d9c18d260bee358677042f501d4e7c95620f773bd6a1b`.

SHA-256 del dump lógico descifrado, verificado antes de restaurar: `1d8cdb6c92e879fd87f1f807273baf799955261fd1c2c2ce73722ee27e420319`.

## Restauración e integridad

Restauración transaccional sin errores en PostgreSQL Supabase `17.6.1.165`, compatible con producción `17.6.1.166`, en bases nuevas creadas desde `template0`. Contenedor dedicado con **`--network none`, sin puertos publicados**, sin Auth, frontend, Edge Functions ni servicios de correo. No disponía de conexión de escritura a producción. El contenedor de ensayo se retiró con sus volúmenes anónimos al terminar; permanece únicamente la copia cifrada y sus evidencias.

La primera restauración completa permitió detectar diferencias de propietarios de extensiones originadas por ejecutar su creación como administrador local. La segunda restauración reprodujo los propietarios de producción: `pgcrypto`, `uuid-ossp` y `pg_stat_statements` como `postgres`; las otras extensiones como `supabase_admin`. La elevación temporal de `postgres` fue exclusivamente local, se retiró después de crear las extensiones y no forma parte del dump ni de una instrucción para producción.

| Comprobación | Resultado |
|---|---:|
| Tablas: recuento y fingerprint de todas las filas, contra el snapshot exportado | **116/116 coincidentes** |
| Restricciones, definición y estado de validación | **1.019 coincidentes** |
| Relaciones, propietarios, ACL efectivos y RLS | **524 coincidentes** |
| Columnas activas, tipos, nulabilidad y valores por defecto | **1.797 coincidentes** |
| Rutinas, cuerpos, firmas, propietarios, configuración y ACL | **614 coincidentes** |
| Políticas RLS | **83 coincidentes** |
| Triggers y estado de habilitación | **1.575 coincidentes** |
| Índices | **380 coincidentes** |
| Vistas | **23 coincidentes** |
| Extensiones, versiones y propietarios | **6 coincidentes** |
| Roles PostgreSQL y membresías | **31 y 25 coincidentes** |
| Erick y Roner: cuenta Auth, app_user, persona, estado y roles | **2 identidades coincidentes** |

Comparación por tabla mediante recuento y MD5 de la concatenación ordenada de filas completas en JSONB, dentro de la misma instantánea; integridad de los archivos mediante SHA-256 y autenticación DPAPI. No se trata de una prueba criptográfica por fila frente a un atacante que elija colisiones MD5. La restauración reconstruyó y validó las restricciones sin desactivarlas ni omitir errores.

Normalizaciones justificadas: mismo `search_path` para descompilar restricciones; orden de ACL y roles; ACL nulos equivalentes a permisos por defecto; representación numérica del controlador frente a JSON; ordinal de columnas activas frente a huecos de columnas eliminadas; OID de nombres generados de triggers internos. No se normalizaron cuerpos de funciones, expresiones de políticas, datos, propietarios ni restricciones diferentes.

El cotejo posterior del ensayo distingue validación declarada e integridad: `realtime.messages.messages_payload_exclusive` ya figura como CHECK `NOT VALID` en el respaldo original. Se conserva exactamente su definición y estado; no se validó ni alteró para hacer pasar la comprobación. No aparecieron restricciones originales nuevas sin validar.

Recuentos relevantes del corte, conservados exactamente:

| Área | Registros |
|---|---:|
| Auth users / identities / sessions | 5 / 5 / 4 |
| app_users / persons / user_roles / app_sessions | 5 / 16 / 6 / 42 |
| Auditoría | **380** |
| Servicios / historial de estados / cierres | 16 / 40 / 13 |
| Clientes / empresas / conductores / vehículos | 4 / 1 / 11 / 10 |
| Documentos de vehículos / asignaciones de conductores | 40 / 10 |
| Pagos de servicios / cuentas por cobrar | 9 / 3 |
| Cajas / movimientos / remesas | 12 / 13 / 4 |
| Gastos / historial | 3 / 5 |
| Liquidaciones / componentes / historial | 7 / 7 / 13 |
| Historial de migraciones | 59 |

Las diferencias respecto al inventario del 21 de noviembre (379 auditorías, 41 app_sessions y 3 sesiones Auth) ya existían en la instantánea inicial del respaldo de hoy. No se atribuyen al respaldo ni a 0058.

Importes almacenados QA, idénticos en producción y copia: aperturas existentes **0 EUR**, caja contable neta **1.405 EUR**, pendientes de CxC **230 EUR**, gastos **160 EUR**, liquidaciones **545 EUR**, fuentes de efectivo aplicadas **30 EUR** y reservadas **170 EUR**. No sumar estos pendientes como si fueran una deuda total independiente, ni trasladarlos a operación real.

La comprobación remota posterior encontró **cero tablas con cambios** frente a la instantánea en los 116 recuentos/fingerprints; también coincidieron los metadatos comparados. Esta es evidencia del intervalo observado, no una promesa de inmovilidad futura de las sesiones. Nuestra ejecución remota solo efectuó lecturas y no invocó APIs que creen, renueven o cierren sesiones.

## Recuperación y límites

1. Conservar esta carpeta completa y el perfil/clave DPAPI del usuario Windows. Sin esa clave no puede descifrarse; no es todavía una copia externa ni una protección ante pérdida completa del equipo. No copiar los archivos descifrados a Git, OneDrive o rutas públicas.
2. Comprobar SHA-256 cifrado del manifiesto; descifrar solo en memoria y verificar SHA-256 del dump original. Este procedimiento se ensayó satisfactoriamente.
3. Crear PostgreSQL 17 compatible en contenedor nuevo, sin red ni puertos. Restaurar primero los roles sin contraseñas y sus membresías. Restaurar la base en una única transacción, con propietarios de extensiones equivalentes a los de producción, sin ignorar errores. Repetir las comparaciones de datos, restricciones, permisos, cuentas e importes.
4. Ante necesidad de recuperar producción: detener nuevas operaciones, obtener autorización específica, evaluar los deltas posteriores al corte y elegir la recuperación dentro del mismo proyecto. **No ejecutar los auxiliares locales contra producción**. No ensayar un restore sobre el proyecto vivo.

La copia permite recuperar el contenido PostgreSQL ensayado dentro de un entorno compatible. **No es un respaldo completo del plano de control de Supabase**: no incluye claves de firma JWT, contraseñas de roles PostgreSQL, configuración externa de Auth/SMTP/URLs, secretos y despliegues Edge, DNS ni configuración de GitHub Pages. Tampoco se probaron inicios de sesión con las cuentas reales ni correos desde la copia; hacerlo no era necesario para comprobar sus registros y habría añadido riesgos. Una reconstrucción total en otro proyecto necesitaría preservar o reconfigurar esos componentes por separado y revisar sesiones.

Esto no impide usar la copia para la recuperación SQL previa a 0058 en el proyecto existente, dado que no se autorizan cambios en dichos componentes externos. Antes de ejecutar una instalación o transición futura deberá confirmarse la vigencia del corte y obtener una copia actualizada si hubo actividad; también sigue pendiente el ensayo de la transición QA/real autorizable en entorno aislado.

Referencia de cobertura: [Backups de Supabase](https://supabase.com/docs/guides/platform/backups). La documentación aclara que los objetos Storage no se incluyen en una copia de base de datos y que las contraseñas de roles requieren tratamiento separado.

No se modificó código funcional, SQL, configuración remota, roles, sesiones ni datos; no se hicieron commits, push o deploy. Se ejecutó `git diff --check`.
