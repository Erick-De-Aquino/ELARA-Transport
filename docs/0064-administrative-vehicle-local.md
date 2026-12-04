# 0064 — Vínculo administrativo y habilitación operativa

Preparación LOCAL. No instalada, sin publicación ni operaciones de negocio remotas.

## Alcance y reglas

- Migración: `20261203181941_0064_administrative_vehicle_links.sql`, creada con el CLI local.
- Nuevo predicado privado `elara_private.vehicle_is_administratively_linkable(uuid)`: vehículo REAL registrado, presente en el ámbito autorizado, no dado de baja y de propiedad admitida (`owned` / `external`). No exige disponibilidad, aprobación externa ni documentación operativa: el vínculo solo autoriza una pareja.
- `admin_assign_driver_vehicle` conserva firma, respuesta, ACL, autorización administrativa, gate de 0063, bloqueos de filas, recibo idempotente y auditoría. Sustituye únicamente el predicado de elegibilidad del vehículo.
- `validate_driver_vehicle_assignment` usa el predicado administrativo y exige conductor REAL activo, sin baja y persona activa. No se modifican Auth ni roles.
- Se conserva la unicidad parcial de pareja activa de 0063. No se recupera exclusividad por conductor/vehículo, transferencia automática ni ocupación al vincular.
- Las RPC de asignación, aceptación e inicio no cambian. Sus triggers y las rutas alternativas a `in_progress` siguen llamando a `vehicle_is_assignable`. La adquisición exclusiva de ocupación de 0063 permanece intacta.

## Documentos y fechas

`vehicle_is_assignable(uuid)` conserva su firma, privilegios y reglas operativas; añade validación temporal a cada documento obligatorio:

1. Documento actual (`replaced_at is null`), estado `valid` o `expiring_soon`.
2. Si el tipo requiere vencimiento, fecha no nula.
3. Toda fecha de vencimiento informada debe ser igual o posterior al día UTC del servidor. El último día es inclusivo.
4. Los tipos sin vencimiento obligatorio pueden omitirlo; si lo informan, también se respeta.
5. `pending`, `expired`, `annulled` y documentos sustituidos no habilitan operaciones. No se cambian datos ni estados históricos.

La evaluación visual utiliza el mismo calendario UTC y condiciones de fechas. Es orientativa: el servidor vuelve a validar cada operación. La VTC pendiente continúa bloqueando servicios aunque haya vínculos activos. La denominación «Disponible» por sí sola no certifica habilitación documental ni legal.

## Interfaz

`catalog-admin.js` separa candidatos administrativos de la evaluación operativa informativa. Conserva UUID, contrato, permisos, recibos, serialización, respuestas inciertas y guards de sesión. El modal usa `.modal--summary`, `.field`, rejilla, `.vehicle-assignment__current` y pie de acciones; los estilos nuevos están limitados a `.administrative-link-modal`. Advierte que el vínculo no habilita servicios ni reserva el vehículo.

No se reactivan los antiguos modales de transferencia ni funciones mock. El código de Servicios y Conductor no cambia.

## Reproducir la validación

Configurar `ELARA_PGLITE_ROOT` con el runtime aislado que contiene PGlite/linkedom. Ejecutar:

```
node scripts/build-administrative-vehicle-0064.cjs
node --test tests/administrative-vehicle-0064.test.cjs tests/administrative-vehicle-link.test.cjs
node tests/vehicles-presentation.visual.cjs
```

`tests/administrative-vehicle-0064.local.cjs` usa exclusivamente PostgreSQL desechable en `127.0.0.1:54434`, sin URL configurable ni credenciales de producción. Crea y destruye solo su base con prefijo `elara_0064_`. Comprueba bloqueos reales entre backends independientes, recibo repetido, pareja duplicada, ocupación exclusiva, liberación y rollback. El contenedor de prueba se detiene al terminar.

Los snapshots comprueban conservación de filas históricas durante instalación, metadatos RLS/ACL de tablas, firmas/OID/ACL de funciones existentes y definiciones ajenas. Solo cambian tres funciones existentes; se añade un helper privado sin EXECUTE para PUBLIC, anon, authenticated o service_role. Los tests financieros son lecturas comparativas en el entorno aislado.

## Instalación futura: requiere autorización separada

1. Revisar SHA-256 del SQL definitivo y diff exacto; reconciliar historial, definición/digest y ACL de dependencias con producción. Obtener respaldo recuperable y repetir inventario QA/REAL, financiero y de servicios/vínculos.
2. Asegurar 0063 instalada, REAL activo, 0057 desactivada y operación quiescente. Inspeccionar primero documentos vencidos o sin fechas obligatorias y asignaciones futuras afectadas: la corrección temporal puede bloquearlas legítimamente.
3. En conexión administrativa autorizada con TLS verificado, aplicar SQL y registro de migración en una transacción controlada. El archivo incluye BEGIN/COMMIT; un instalador que envuelva la transacción debe retirar exclusivamente estos delimitadores y retener su propio COMMIT hasta finalizar verificaciones. No doble transacción ni registro fuera de la misma transacción.
4. Antes del COMMIT verificar firmas, ACL, RLS, índices 0063, filas históricas, auditorías y finanzas intactas; helper no expuesto; definición de los tres contratos esperada. Ante cualquier fallo: ROLLBACK y detenerse.
5. Publicar el frontend coordinadamente solo después de comprobar la instalación. No crear vínculos o servicios reales como prueba automática.

## Recuperación ante errores

- Fallo antes del COMMIT: ROLLBACK revierte todo, incluido el helper y cualquier registro transaccional de migración.
- Tras COMMIT: detener escrituras y revisar estado antes de actuar. `0064-administrative-vehicle.rollback.sql` restaura únicamente RPC/trigger administrativos anteriores, preservando todos los vínculos y auditorías; requiere operación quiescente y frontend anterior coordinado. No elimina vínculos pendientes ni ocupaciones históricas, ni modifica el historial de migraciones automáticamente.
- La recuperación conserva deliberadamente el endurecimiento de vencimientos de `vehicle_is_assignable`; no reintroduce la aceptación de documentos vencidos. Revertir esa protección exige revisión y autorización específicas. Después de la recuperación, actualizar un vínculo con vehículo no operativo vuelve a estar sujeto al control anterior.
- No ejecutar recuperación automáticamente ni borrar registros de migración instalados. Registrar la recuperación mediante el procedimiento de historial autorizado.

## Riesgos y límites

- El cambio temporal puede revelar documentación incorrecta previamente tolerada. Corregir documentos solo con evidencia administrativa legítima; nunca marcar una autorización pendiente como válida.
- El texto visual no prueba habilitación: datos, reloj del cliente o permisos pueden cambiar. El servidor es autoritativo y usa su día UTC.
- La vinculación es administrativa; no equivale a reserva, habilitación comercial, aprobación externa ni acceso Auth al portal.
- No se ha modificado ni utilizado VEH-0011, SRV-000017 o las identidades de Erick/Roner en las pruebas; los datos son fixtures aislados.

## Resultado local — 03/12/2026

- SHA-256 reproducido sin diferencias: `1cb61001e71dc4ca263086d4a8bb64aebef0ed4005a6a8190724e78ec934d466`.
- PostgreSQL/PGlite 0064: 8/8; PostgreSQL 17 nativo, sesiones independientes: 13/13. Rollback de fallo de auditoría, historial, finanzas, ACL/RLS, QA/REAL y recuperación administrativa comprobados.
- Suite relacionada final: 132/132, incluidos 11 casos del modal administrativo, catálogo y regresiones de Vehículos/0063. Las pruebas nuevas de UI también verifican que confirmar o reconciliar por lectura no superpone modales ni desbloquea el fondo de la ficha.
- Cobertura global consolidada: 972 casos aprobados, sin fallos pendientes. La primera ejecución global dio 931 PASS y dos archivos que no arrancaron por omitir `ELARA_SUPABASE_SDK_FILE`. Los 35 casos de esos archivos pasan con el SDK local fijado por hash; se repitieron además los casos nuevos/ampliados y la suite relacionada sobre el estado final. El total consolidado reemplaza los dos errores de arranque por sus casos reales, y añade los 2 casos SQL y 4 casos UI agregados después de iniciar la ejecución global; no suma repeticiones.
- Navegador local: 390, 640, 768, 1024 y 1440 px, alturas de 900 y 520 px; campos, aviso de no habilitación, selección por UUID, scroll, foco, Tab y Escape comprobados. Se conservan las pruebas visuales previas de ficha y alta de vehículo.
- `git diff --check` correcto. Diez archivos ajenos conservados por comparación SHA-256. Ninguna conexión de producción en estas pruebas; contenedor PostgreSQL desechable retirado al finalizar.
- Dictamen local: APTO para solicitar autorización de instalación coordinada. No instalado ni publicado.
