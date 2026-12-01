# 0062 — Instalación confirmada y paquete autorizado de itinerarios

Proyecto `pfdvehcyauoncxeolcjc`, autorización expresa del propietario del 01/12/2026. Instalación exclusiva de `20261130212801_0062_admin_service_itinerary.sql`; ninguna migración adicional.

## Backend confirmado

Versión registrada: `20261130212801`, nombre `0062_admin_service_itinerary`. COMMIT confirmado el **01/12/2026 a las 14:53:12 UTC (15:53:12 Europe/Madrid)**. Verificación posterior de solo lectura satisfactoria. Registro del contenido SQL íntegro en `statements`, dentro de la misma transacción; no hubo repetición ni resultado incierto.

SHA-256 del SQL ensayado, instalado y versionado:

`8788a84822eef257460043dc8e02181f3d6c61b538733975a3a00a31631576cd`

Preflight: proyecto ACTIVE_HEALTHY, session pooler 5432, ejecutor legítimo `postgres`, certificado CA y nombre de servidor comprobados con `rejectUnauthorized=true` y socket autorizado: TLS efectivo `verify-full`. El tramo interno pooler–PostgreSQL informa SSL false; no se modificó ni se relajó la conexión del cliente.

Historial 0058/0059/0060/0061 reconciliado contra sus fuentes locales; 0062 ausente antes de instalar. No se usó un push global de migraciones ni se renumeraron versiones anteriores. Respaldo cifrado recuperable del 26/11/2026: hash cifrado, descifrado y hash del dump revalidados, con evidencia de restauración de 119 tablas. Evidencia actual previa al DDL cifrada y conservada fuera del paquete público. Recuperación específica documentada en `docs/0062-service-itinerary-local.md`; no se ejecutó reversión alguna.

Las comparaciones del catálogo se ensayaron también en PostgreSQL 17 nativo, la misma versión mayor de producción. La diferencia inicial con el motor en memoria se debía a la representación de NOT NULL en los catálogos; el contraste nativo de columnas, constraints, índices, políticas y triggers coincide exactamente, sin omitir comprobaciones ni modificar producción para acomodarlo.

## Seguridad e integridad

- RPC nueva `admin_create_service_with_itinerary`: definición, firma, defaults, propietario postgres, `SECURITY DEFINER` y `search_path=pg_catalog` coinciden con el artefacto ensayado.
- EXECUTE efectivo: authenticated sí; anon y service_role no. La autorización administrativa interna `require_admin_user()` precede a validación, bloqueo y recuperación de recibos. REAL activo y cliente REAL elegible exigidos explícitamente.
- Ningún permiso directo nuevo de escritura en `service_locations`; sus RLS, índices y constraints permanecen intactos. Recibos privados con RLS, sin políticas API ni privilegios de acceso para anon/authenticated/service_role; tabla vacía tras instalar.
- Las **334 funciones anteriores** conservan definición, firma, propietario, permisos y atributos. Esto incluye create/update clásicos, overview del conductor, asignación/aceptación y los contratos financieros.
- Comparación transaccional de **79 tablas de negocio**, estructura y vistas: sin DML de negocio ni cambios ajenos. Auditorías anteriores intactas (809 al preflight); ningún servicio, ubicación, cobro, rendición o liquidación generado.
- Las tres cajas REAL siguen activas e independientes, apertura y saldo calculado **0,00 EUR**, sin movimientos: central, Erick y Roner. Conservadas las **12 cajas QA** y sus movimientos históricos.
- Identidades Auth, roles y vínculos sin cambios. REAL activo, cero clasificaciones pendientes y rollout 0057 desactivado.
- Se emitió la notificación de recarga del esquema PostgREST dentro del COMMIT. No se invocó la RPC de alta en producción para comprobarla ni se suplantaron sesiones.

Asesor de seguridad revisado: los avisos de API SECURITY DEFINER autenticada y tabla privada con RLS sin políticas corresponden al diseño intencional de autorización/denegación. Las vistas señaladas por el asesor son anteriores e idénticas a la línea base: sin SELECT anónimo y con guards administrativos o de conductor; no se alteraron. El aviso previo de protección de contraseñas filtradas desactivada queda fuera de esta intervención y no se cambió Auth.

## Frontend y publicación autorizados

Direcciones completas obligatorias, nombres opcionales, hasta 20 paradas del borrador, resumen y detalle ordenados y lectura del conductor acotada a los UUID autorizados por su overview y RLS. Sin edición de trayectos guardados ni cambios de lógica financiera.

El paquete reproducible contiene **57 archivos públicos**. SHA-256 agregado de los archivos ordenados mediante `scripts/package-pages.cjs`:

`e095c46245494515a7023ce7d69bc414ed8a198de06525e8eae565ffed3c35d5`

SQL, documentación, pruebas, respaldos, evidencias privadas y credenciales quedan fuera de ese paquete. `.gitattributes` conserva los bytes exactos del SQL instalado. La publicación se realiza exclusivamente mediante un push normal a main y el workflow habitual `pages.yml`, sin despliegue manual adicional. Las evidencias de commit/workflow y comparación HTTP se conservan en `temp/0062-pages-*-safe.json` y se comunican al finalizar.

Validación previa: suite global de preparación **902 PASS / 0 FAIL**; repetición del alcance de publicación **88 PASS / 0 FAIL**; dos casos de concurrencia real entre backends PostgreSQL 17 PASS; ensayo nativo de rollback de DDL/historial y registro transaccional PASS; Chrome en 390/640/768/1024/1440 px PASS; `git diff --check` correcto. Todas las altas de prueba pertenecen exclusivamente a bases locales desechables.

Pendientes para el propietario: validación con sesiones legítimas de Administración y Conductor, navegación multirrol y primer servicio REAL auténtico introducido personalmente. Esta intervención no utiliza la creación productiva como prueba.
