# 0068 — Edición de servicios y renovación de aceptación

La edición administrativa utiliza versiones de las condiciones del servicio. Cambiar fecha, hora u observaciones relevantes antes del inicio conserva el historial, renueva la asignación y exige una nueva aceptación del conductor. Las notas internas no renuevan la asignación. El estado operativo y el de asignación permanecen separados.

La migración añade tres tablas privadas con RLS, dos triggers y tres RPC públicas con autorización administrativa o del conductor propietario. Reutiliza los contratos de asignación, reasignación y aceptación. No modifica definiciones de funciones anteriores, precios, fiscalidad, cobros, cajas ni liquidaciones. No amplía campos comerciales editables ni permite editar servicios iniciados o completados.

El frontend presenta fecha DD/MM/AAAA y hora HH:mm en Europe/Madrid, con validación de cambios horarios. Rechaza condiciones desactualizadas y respuestas inciertas no provocan reintentos automáticos.

Migración: `20261205151548_0068_service_edit_acceptance.sql`.

SHA-256: `6fd116b1f8f10df80bfc06b68e1eb8d3e906ef6a8d79fe013665cdf060366bdb`.

Validación previa: 1.077 pruebas globales, 27 escenarios PostgreSQL nativos y 12 combinaciones visuales de edición, además de las regresiones de asignación, alta y detalle. El preflight admite cajas con movimientos y saldos no nulos, exige integridad del libro completo y comprueba contratos, permisos y asignaciones.

Procedimiento de instalación: respaldo fresco cifrado, restauración aislada sin red, ensayo de SQL y controlador, instalación de una sola migración dentro de una transacción, comparación de todas las tablas históricas del dominio y del libro financiero antes de COMMIT y verificación posterior de solo lectura. La publicación del frontend requiere backend y recursos públicos correspondientes a la misma versión. Los clientes antiguos deben recargar para aceptar servicios revisados.

Los resultados de producción, respaldos y evidencias operativas se conservan localmente y no se incluyen en el paquete público. Esta documentación describe el contrato y el procedimiento; no sustituye el informe privado del resultado de instalación.
