# Identidad del instalador en el ensayo restaurado

## Causa reproducida

El intento 0112 `settlement-workspace-0112-attempt-1` superó respaldo, equivalencia de seguridad, ensayo y preflight, pero el comparador exacto rechazó el catálogo posterior al DDL. El ROLLBACK quedó confirmado y no se ejecutó COMMIT ni Git. El catálogo esperado cifrado muestra las funciones nuevas bajo `supabase_admin`, identidad del bootstrap de restauración. El instalador usa la conexión PostgreSQL del proyecto como `postgres`.

La reproducción aislada del mismo SQL demuestra que sólo cambian las filas de funciones nuevas, sus propietarios y ACL: `elara_private.settlement_workspace_class_0112(jsonb)` y `public.list_settlement_workspace_0112(...)`. Bajo el bootstrap, el propietario/grantor es `supabase_admin`; bajo el instalador es `postgres`. En la función pública desaparece además el privilegio del propietario del bootstrap. Todas las funciones existentes y todas las demás secciones del catálogo permanecen iguales. No corresponde normalizar estas diferencias: el catálogo esperado debe derivarse del mismo contexto de ejecución que producción.

## Corrección general

`engine.cjs` captura `current_user`, `session_user` y `role` mediante PostgreSQL junto a cada referencia. Antes del ensayo, `execution-context.cjs` exige la misma comprobación nativa de aislamiento del restaurador: conexión SocketClient, contenedor sin red ni puertos públicos. Sólo en esa conexión reproduce la identidad con SET SESSION AUTHORIZATION y SET ROLE soportados y exige igualdad exacta posterior. No modifica objetos, roles ni privilegios. No modifica el contexto de la conexión productiva. La corrección no contiene excepciones de versión, esquema o función.

Se mantienen el comparador completo, la equivalencia de restauración, Auth, RLS, permisos efectivos, auditoría, economía y concurrencia. Límites productivos intactos: bloqueo 3.000 ms, sentencia 8.000 ms y transacción 30.000 ms.

## Validación

- 6 pruebas unitarias específicas: reproducción de identidad y rol, contexto sin SET ROLE, datos incompletos, fallo de cambio, identidad no coincidente, rechazo remoto incluso si el llamante declara aislamiento y quoting de identificadores.
- 11 comprobaciones nativas específicas en una copia restaurada sin red: reproducción del fallo, igualdad exacta con la misma identidad, ausencia de cambios en funciones existentes, rechazo de propietario alterado, ampliación y pérdida de privilegios, baseline idéntico tras los ROLLBACK.
- `node tests/publication/validate.cjs`: PASS definitivo, 281 pruebas unitarias, 2 pruebas de catálogo, 4 de restauración y 11 escenarios integrales. Evidencia original: `temp/publication-regression-1nmHRH` y `temp/publication-validation-4w6Zwg`. Las pruebas de restauración incluyen 11 comprobaciones nativas de seguridad. Todas las operaciones de esas pruebas fueron aisladas, sin conexiones productivas ni mutaciones Git.
- Se conserva el primer fallo unitario del mock de captura, corregido para devolver también la identidad nativa sin retirar ninguna aserción de auditoría. Un ensayo intermedio se detuvo correctamente por TOOLCHAIN_CHANGED al completarse el endurecimiento del aislamiento durante su ejecución. El ensayo definitivo usó el toolchain congelado y superó toda la batería. Estos incidentes fueron exclusivamente locales.

## Reutilización y alcance

Los 53 artefactos originalmente aprobados conservan sus bytes. No se repiten las 132 ejecuciones funcionales, las 28 superficies ni las 26 comprobaciones PostgreSQL de 0112. La dependencia documental de ese expediente se conserva como copia exacta `publication-procedure-approved-local.md`, con su hash original. El certificado se vuelve a vincular a esa ubicación histórica, sin atribuir nuevas ejecuciones a las pruebas anteriores. La receta auxiliar separada vincula el procedimiento vigente, el publicador corregido y sus pruebas nuevas.

Se añaden únicamente el módulo común, la integración de captura/ensayo, la exportación del guard de aislamiento existente, pruebas, documentación y evidencias auxiliares. La interfaz, el SQL de 0112, los contratos económicos y los controles funcionales aprobados no se modifican. Simuladores y herramientas internas continúan fuera del paquete público. El resultado productivo definitivo se documenta en `docs/settlement-workspace-0112-publication-report.md`.
