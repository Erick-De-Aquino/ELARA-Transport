**Actualización 24/11/2026: ACCESOS QA RETIRADOS**, COMMIT confirmado a las 12:33:24 UTC; [resultado y garantías](0058-qa-access-withdrawal-result.md). Clasificación 399 QA / 2 REAL / 0 pendientes intacta. REAL desactivado, aperturas cero y 0057 desactivada. No repetir retiradas. Las indicaciones anteriores sobre retirada pendiente son históricas.

# 0058 — Procedimiento individual e instalación inerte completada

**La instalación inerte autorizada ya se completó; NO reejecutar el artefacto.** Versión `20261122005800`, COMMIT del 22/11/2026 a las 14:21:16 UTC; [resultado](0058-installation-result.md). Este procedimiento se conserva como evidencia de ejecución. La clasificación se completó después con autorización separada; las fases restantes siguen pendientes de autorización. REAL está desactivado. El segundo respaldo externo permanece POSPUESTO por el propietario.

**Clasificación autorizada COMPLETADA**, COMMIT del 22/11/2026 a las 14:39:57 UTC: 399 QA, 2 REAL y 0 pendientes; [resultado](0058-classification-result.md). No repetir la revisión de estas 401 filas. Retirada QA, apertura, activación y publicación siguen sin ejecutar.

## Identificación del artefacto

- Proyecto permitido: `pfdvehcyauoncxeolcjc`.
- Rol de despliegue obligatorio: **`postgres`**. No sustituir por `supabase_admin`: los propietarios de los nuevos helpers privados deben ser compatibles con las funciones existentes de 0051/0057. No ampliar GRANT como sustituto de ejecutar con el rol previsto.
- Fuente local corregida para conservar la agrupación de rendiciones sobre vistas filtradas: `supabase/migrations/0058_operation_scope.sql`.
- SHA-256 de fuente: `57cf8aaf96abf4e1fd0e68cf93a0a74f1b4661dab786b7917f158b16beb0e4b6`.
- Versión propuesta: **`20261122005800`**, nombre `0058_operation_scope`.
- Artefacto: [0058-atomic-deployment.sql](0058-atomic-deployment.sql).
- SHA-256 del artefacto con guarda de rol: `c6c7e33375e1e585ea7cf7a2a1fef21662b724a716f36b58b05651f42196825b`.
- Manifiesto: [0058-atomic-deployment.sql.manifest.json](0058-atomic-deployment.sql.manifest.json).
- Preparador sin red ni cliente SQL: `node scripts/prepare-0058-deployment.cjs`. Regenera solo artefactos locales, nunca el manifiesto ni la fuente aprobados de 0058.

La fuente se incorpora sin sus delimitadores externos de transacción. Su registro íntegro se añade como `statements` al historial **dentro de la misma transacción**. El artefacto no contiene datos del respaldo, contraseñas ni tokens; sus únicos datos de inventario son recuentos agregados. Las clasificaciones individuales no están incluidas ni se aprueban por aplicar este archivo.

## Preflight inmediato obligatorio

1. Autorización expresa del propietario para el artefacto/hash/versión, con instalación inerte como único alcance.
2. Confirmar proyecto por la conexión Session pooler fijada, puerto 5432, usuario `postgres.<project-ref>`, base `postgres` y rol efectivo `postgres`. TLS `verify-full`, CA `prod-ca-2021.crt` y validación del nombre del servidor. No imprimir credenciales ni URL completa. El SQL no puede certificar por sí solo el host del proyecto: esta comprobación es externa y obligatoria.
3. Verificar 0056/0057 presentes, 0058 ausente, historial esperado y ningún objeto incompatible. Repetir los pins de las 169 funciones y 19 vistas y los hashes de fuente/manifiestos.
4. Revisar la vigencia del manifiesto cifrado, cantidades y digests. Los 401 registros de dominio esperados deben seguir siendo los aprobados; un cambio exige detenerse, no regenerar el artefacto para aceptarlo automáticamente.
5. Confirmar recuperación disponible: respaldo original intacto, descifrable y con restauración probada. Comparar estrictamente esquema, contratos, identidades, permisos, finanzas, auditoría y datos operativos; las tablas dinámicas Auth requieren comparación de campos estables y explicación de cada variación mediante parentesco, identidad y tiempos de renovación, no igualdad ciega de fingerprints. Cualquier cambio desconocido bloquea. La segunda copia externa independiente sigue pospuesta; el respaldo principal depende de DPAPI y del perfil Windows original.
6. Confirmar que no se ejecutarán otros archivos, seeds, scripts QA, cambios Auth, operaciones de 0057, Edge Functions ni frontend.

## Instalación individual futura

El ejecutor deberá cargar el artefacto exacto verificado a `psql -X`, con `ON_ERROR_STOP=1`, por la conexión segura validada. No pasar credenciales en argumentos ni registrar el contenido de resultados sensibles. No usar `db push`, concatenar migraciones ni añadir un segundo COMMIT para registrar historia.

El archivo contiene BEGIN/COMMIT únicos de ejecución, `search_path=public,extensions`, zona UTC, `lock_timeout=5s`, `statement_timeout=60s` y bloqueo asesor de instalación. Antes de modificar objetos exige el rol correcto, dependencias, ausencia de 0058 y los recuentos esperados. Comprueba posteriormente que:

- Los datos existentes conservan su fingerprint; 0057 y sus cuerpos protegidos no cambian.
- `enabled=false`, **401** filas pending, ninguna apertura y **55** vistas de ámbito.
- Los cuerpos posteriores de las **169** sustituciones coinciden con el manifiesto.
- Activación no ejecutable por anon/authenticated/service_role; 0057 sigue apagada.
- Hay un único registro `20261122005800 / 0058_operation_scope`.

Cualquier excepción aborta la transacción. Una reinstalación se rechaza; no es un procedimiento para repetir a ciegas. La notificación de recarga PostgREST se emite en la misma transacción y no publica el frontend.

## Clasificación, retirada de accesos, apertura y activación

Son fases posteriores con autorización propia, **no se ejecutan por instalar el artefacto**. Consultar [el preflight final](0058-final-preflight.md) y el resultado del ensayo antes de aprobar su orden definitivo.

1. Confirmar los UUID/digests del manifiesto propuesto. Revisar por RPC las 401 filas de dominio: **399 QA y 2 REAL**, con motivo y sesión legítima de propietario Superadministrador. No enviar filas estructurales, Auth ni auditoría al registro `operation_origin`.
2. Retirar los tres accesos QA mediante el contrato 0051, con claves idempotentes y motivos aprobados. Se conservan las cuentas Auth y referencias históricas; solo dos app_users protegidos deben quedar activos. No utilizar operaciones nuevas de 0057.
3. Abrir central real nueva con **0 EUR**, parámetros y clave aprobados; suspender la central QA por su snapshot. Releer y revisar como QA el digest actualizado de esa central. Ningún movimiento compensatorio, reversión, traslado de saldo o liberación de reservas.
4. Confirmar pending=0, digests vigentes, grafo coherente, identidades/roles protegidos y apertura única. Invocar la activación privada en transacción separada con límites de bloqueo y evidencia aprobada.
5. Verificar con lecturas autorizadas la exclusión QA en tablas/RPC/RLS, saldos/reservas/deudas reales iniciales cero y conservación de historia. No crear fixtures en producción.
6. Publicar el frontend únicamente con otra autorización, artefacto nuevo fijado por hash y verificación de compatibilidad/caché. El workflow publica solo `dist/pages`; no reutilizar el hash de la publicación anterior ni publicar el callback administrativo pendiente.

## Evidencias y recuperación

Guardar fuera de rutas públicas: hora UTC, hashes, versión, rol efectivo, resultado TLS, cantidades antes/después, SQLSTATE, confirmación explícita de COMMIT y comprobaciones posteriores. No imprimir filas ni tokens. Los informes en Git contienen solo resultados agregados.

- Fallo antes de COMMIT: comprobar rollback de objetos, historia y datos. No continuar las fases siguientes.
- Resultado incierto: reconectar en solo lectura; consultar historia, estado y objetos antes de decidir. No reintentar automáticamente.
- Clasificación o apertura parcialmente confirmada: no presumir que rollback de otra fase las revierte; leer recibos/digests y detenerse.
- Activación confirmada: no hay contrato de desactivación. No poner `enabled=false` manualmente.
- Restauración: requiere autorización y conservación previa de deltas; restaurar una base anterior puede reactivar accesos QA y alterar la validez de sesiones. Coordinar acceso y frontend antes de reabrir.
- Auth/SMTP/Edge/CDN son externos al restore PostgreSQL: este ensayo no acredita su rollback. No iniciar correos, invitaciones ni cambios de esos componentes como parte del procedimiento SQL.
