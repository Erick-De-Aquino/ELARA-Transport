# Publicador común: actividad dinámica de sesiones

Fecha: 29 de diciembre de 2026. Alcance: infraestructura auxiliar. No se modifican SQL ni frontend aprobados de 0110, ni la solución de equivalencia de seguridad de restauración.

## Causa y evento acreditado

El intento 3 terminó antes de DDL, con ROLLBACK confirmado: trataba `active_context` como identidad inmutable y toda incorporación a `public.audit_logs` como alteración de registros estables. El rechazo inicial visible fue `STABLE_RECORDS_CHANGED public.audit_logs`; la reconciliación específica identificó además `APP_INVARIANT_active_context`.

La captura de origen es de las 20:12:24 UTC y la posterior de las 20:17:51 UTC. Entre ambas consta exactamente un evento de contexto, a las **20:14:36.719735 UTC**, transacción **27834**, `login_context_change`, `database_trigger`, `public.app_sessions`, con cambio exclusivo de `active_context`: **conductor → superadmin**.

Identificadores unívocos mediante SHA-256; los valores originales permanecen en la evidencia cifrada:

| Vínculo | SHA-256 |
|---|---|
| Sesión de aplicación | `168177f38061b064f4adfc833c9a8212caf48a31a13e7dff8f86ca473ac14dbd` |
| Sesión Auth | `316d5fbec811d6c47430ff817904a1f9c03c56c8c8ddcb34423e7607d3388e37` |
| Identidad Auth | `c1774e1d2736dd63315a31b3b6ea8659070e1dce78855579bc5a8fbfd82c7e66` |
| Identidad de aplicación | `cff684f11d07661ca49da00f2e135ddcd4dcb978c55bf3c31432f5f206a0fc9c` |

Los tres roles ya estaban activos: Administración desde 28/09, Superadministración desde 03/11 y Conductor desde 26/11, sin fecha de finalización. Los hashes completos de asignaciones, identidades, permisos y vínculos permanecen iguales. No hubo asignación de privilegios nuevos ni cambio de ámbito operativo.

La caducidad de aplicación de la captura inicial era 20:09:51 UTC. Auth renovó la misma sesión a las **20:14:15.757930 UTC**, antes del evento; la captura posterior conserva caducidad **21:14:15 UTC**, sin revocación. La rotación de tokens y sus vínculos pasan el comparador Auth existente. Se comprueba el límite nativo `not_after` y la autorización actual de la identidad.

El mecanismo acreditado es la actualización de la misma sesión bajo los contratos inalterados de cambio/registro de contexto, seguida de su trigger de auditoría. Los permisos efectivos impiden a `anon` y `authenticated` escribir directamente ambas tablas o invocar el escritor de auditoría. El catálogo aprobado conserva RPC, trigger, propietario, RLS y SECURITY DEFINER. El evento no tiene `request_id`; no existe evidencia de acceso HTTP que permita distinguir qué RPC de contexto lo originó. No se atribuye una llamada HTTP concreta sin evidencia.

Se reconstruyeron ambas ventanas de auditoría mediante lectura nativa consistente. El hash íntegro de los **1.864 eventos anteriores** coincide con el respaldo; al añadir el único evento acreditado coincide exactamente el hash de los **1.865 posteriores**. Las filas económicas y el esquema permanecen iguales. No hubo escrituras productivas de diagnóstico.

Evidencia: `docs/customer-credit-0110-evidence/session-activity/native-event-proof.json`, con enlace y hashes de la prueba DPAPI conservada en el intento 3.

## Corrección general

`scripts/publication/session-activity.cjs` captura roles con intervalos, límites nativos Auth, ACL efectivas e inventario completo de auditoría por ID/hash. Reconcilia todas las transiciones nuevas, también cadenas y vueltas al perfil inicial. Cada evento debe enlazar actor, identidad y sesión; ambos perfiles deben estar autorizados antes de la ventana y vigentes al ocurrir el evento. Una sesión revocada, caducada o sin autorización nativa actual no acredita una transición.

`APP_INVARIANT_active_context` permanece para cualquier diferencia no acreditada. `audit_logs` tampoco se excluye de los registros estables: sólo admite incorporaciones reconciliadas después de verificar seguridad, inmutabilidad histórica y correspondencia exacta de hashes de ambas capturas. Campos, operaciones y eventos desconocidos bloquean.

La revisión conjunta conserva las comprobaciones de credenciales, roles, identidades, esquema, revocaciones, login/logout auditados y rotación. Añade detección de retrocesos de heartbeat/caducidad y comprobación nativa de `not_after`. También acredita mediante regresión la carrera entre capturas READ COMMITTED: el agregado de auditoría y su inventario completo de filas proceden ahora de la misma sentencia SQL. No se excluyen filas o campos; una modificación histórica sigue bloqueando. La economía, históricos, controles de concurrencia y límites temporales permanecen estrictos e independientes. No se desconectan usuarios ni se modifican sus contextos para publicar.

Archivos auxiliares afectados: módulo nuevo, `security.cjs`, `engine.cjs`, `publication-preflight-policy.cjs`, pruebas específicas, validador oficial, `AGENTS.md`, procedimiento y expediente. No hay excepciones de versión, tabla de notificaciones o identidad.

## Validación y conservación

Las **220 pruebas unitarias** pasan, incluidas **42 específicas** con positivos y negativos: transición preautorizada, renovación, nueva sesión con linaje, múltiples cambios, auditoría incompleta o alterada, actor/sesión diferentes, contexto no autorizado, asignación de roles, elevación, ámbitos, revocación, caducidad, timebox, ambigüedad y campos desconocidos. La integración verifica también que los hashes de auditoría no puedan evitar el gate de seguridad.

Las pruebas nativas de catálogo (2) y restauración (4, con 11 verificaciones PostgreSQL) pasan. El primer ensayo local de publicación detectó correctamente `TOOLCHAIN_CHANGED` durante la edición del auxiliar; se conserva como intento local inválido, sin operaciones productivas. El ensayo aislado posterior pasa sus **11 escenarios**, incluidos rollback económico, pérdida de acuse COMMIT, permisos, auxiliar ausente, lectura mutante, paquete incorrecto, alcance backend y concurrencia nativa. Se reutiliza este resultado para las ramas aisladas sin perfil ELARA; la última vinculación atómica de auditoría sólo afecta al perfil ELARA y tiene su regresión específica posterior. No se atribuye a los fixtures un ejercicio del esquema real de ELARA: el intento autorizado debe comprobarlo con restauración fresca.

Se reutilizan las 140 regresiones funcionales y 64 comprobaciones Chromium: certificado `b2683b37f1b0f472a036457eafe4521c489e07293146285906fc91e5d876cffb`. El paquete conserva 62 recursos y SHA-256 `ac988b00e2768700db154b342d73b2738a5a2a45326175cbfff1cd20f73c361d`; SQL conserva `11c95e2880d64c477a28e50d882a2528d923acc02a4c70acaccf2bbb6e7418df`.

Los módulos `restore-security`, `restore-check`, `runtime`, `catalog` y `docker`, y sus evidencias originales permanecen intactos. Una nueva publicación requiere su propio respaldo fresco, restauración, Auth y controles temporales; este informe no los sustituye.

## Límites deliberados

Un cambio de contexto ya caducado al capturar no se convierte en autorización actual. Los eventos sin linaje demostrable y la actividad económica que no supere sus controles independientes siguen bloqueando; no se normalizan para continuar. La auditoría prueba el cambio autorizado de la sesión, sin inventar registros HTTP ausentes. Los componentes externos gestionados por Supabase conservan los límites ya documentados por la solución de restauración.
