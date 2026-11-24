# 0058 — Instalación inerte completada

**DICTAMEN: INSTALACIÓN INERTE COMPLETADA.** Proyecto `pfdvehcyauoncxeolcjc`. COMMIT confirmado el **22/11/2026 a las 14:21:16 UTC**; verificación posterior finalizada a las **14:21:25 UTC**. Se ejecutó una sola vez el artefacto autorizado. Ninguna fase posterior está autorizada ni fue ejecutada.

Fase posterior autorizada: [clasificación completada](0058-classification-result.md) el 22/11/2026 a las 14:39:57 UTC, 399 QA / 2 REAL / 0 pendientes. Este informe conserva el estado histórico de la instalación; REAL continúa desactivado y las fases restantes no se han ejecutado.

## Resolución de las diferencias Auth

El bloqueo del preflight de las 13:56 UTC queda resuelto mediante comparación de campos y relaciones, no aceptando indiscriminadamente fingerprints distintos. Se leyó el respaldo original en memoria y se comparó con una instantánea remota REPEATABLE READ READ ONLY. No se escribieron valores Auth descifrados en disco ni se mostraron/guardaron tokens, hashes de contraseñas o credenciales.

| Tabla | Diferencia concreta respecto al respaldo |
|---|---|
| auth.users | Mismos 5 usuarios e identificadores; solo updated_at cambia en las dos cuentas protegidas. |
| auth.sessions | Mismas 4 sesiones e identidades; updated_at/refreshed_at cambian en 2 sesiones. Una IP se actualiza durante la renovación; user_agent y atributos estables se conservan. |
| auth.refresh_tokens | 16 → 19 registros: 3 tokens nuevos y 2 anteriores marcados revoked con updated_at actualizado. |
| public.app_sessions | Mismas 42 sesiones y vínculos; solo updated_at, expires_at y last_seen_at cambian en 2 sesiones de aplicación. |

Las tres rotaciones pertenecen a **dos sesiones existentes de Erick y Roner**. Se verificaron parentesco hasta tokens previos al respaldo, correspondencia usuario/sesión, ausencia de ciclos, un token vigente por sesión y coherencia de las fechas de creación, renovación y actividad. La actualización de IP es metadato de una de esas renovaciones, con el mismo user_agent y sin sesión o identidad nueva.

**No hay cambios críticos detectados:** se conservan todos los identificadores, correos, contraseñas y demás atributos estables, metadatos de autorización, roles, privilegios y relaciones app_users/persons. Los valores sensibles se compararon únicamente en memoria; el informe contiene solo resultados y nombres de campos.

El comportamiento coincide con [la renovación de sesiones de Supabase Auth](https://supabase.com/docs/guides/auth/sessions) y con el flujo publicado de ELARA: TOKEN_REFRESHED sincroniza la sesión de aplicación y initialize_app_session actualiza last_seen_at y amplía expires_at. confirmed_at se reconstruyó con su expresión generada original LEAST(email_confirmed_at, phone_confirmed_at), porque pg_dump omite los campos generados en COPY; no se ignoró esa columna ni se cambió el esquema.

El criterio nuevo permite exclusivamente esas variaciones, tras verificar identidades, parentesco y tiempos; cualquier campo no explicado, identidad nueva, vínculo diferente, reversión de revocación o cadena rota sigue bloqueando. **4 controles locales** comprobaron aceptación del caso legítimo, rechazo de un cambio de identidad y de parentesco roto, y restauración del control positivo. Fueron cambios en memoria, sin mutaciones remotas.

## Preflight inmediato y ejecución

- **66 hashes** coincidentes con el último ensayo; SQL, artefacto y manifiestos no se editaron ni regeneraron.
- Session pooler **5432**, base y rol efectivo **postgres**, proyecto fijado por el usuario de conexión.
- Certificado aprobado **prod-ca-2021.crt** y nombre del servidor verificados; ejecución por libpq/psql con **sslmode=verify-full**. Las credenciales se suministraron solo por una tubería al proceso transitorio, sin argumentos, archivos ni logs de contraseñas.
- 0056 y 0057 presentes, 0058 ausente antes de ejecutar; 0057 desactivada y ningún objeto en conflicto.
- **169 funciones y 19 vistas** sin deriva previa; estructura, permisos, roles, RLS, restricciones, auditoría, finanzas y datos sujetos a clasificación coincidentes.
- Respaldo principal original disponible, descifrable y con hashes coincidentes; restauración y ensayo anteriores verificados. Se conserva intacto aunque haya actividad posterior de sesiones. Segundo respaldo externo pospuesto por decisión del propietario.
- Se aplicó únicamente **docs/0058-atomic-deployment.sql**, con su transacción y registro de historial integrados; lock_timeout=5s y statement_timeout=60s. Sin db push, seeds, QA ni SQL adicional de escritura.
- Proceso terminado con código **0**, **COMMIT confirmado**, sin SQLSTATE de error, timeout ni reintento automático.

| Elemento | Valor comprobado |
|---|---|
| Versión registrada | **20261122005800** |
| Nombre | **0058_operation_scope** |
| Registros de esta versión | **1** |
| Statements registrados | **1**, contiene la fuente íntegra |
| SHA-256 de fuente instalada y registrada | `57cf8aaf96abf4e1fd0e68cf93a0a74f1b4661dab786b7917f158b16beb0e4b6` |
| SHA-256 del artefacto ejecutado | `c6c7e33375e1e585ea7cf7a2a1fef21662b724a716f36b58b05651f42196825b` |

El hash de la fuente registrada en statements[1] se recalculó en PostgreSQL y coincide. El historial anterior de migraciones se conserva íntegro, incluidas 0056 y 0057.

## Verificación posterior de solo lectura

| Comprobación | Resultado |
|---|---|
| Estado REAL | **enabled=false** |
| Clasificación | **401 pending**, 0 revisadas; no se llamó a la RPC de clasificación |
| Aperturas REAL | **0** |
| Operaciones nuevas de 0057 | **0 activadas** |
| Cuerpos de funciones | **169/169** coinciden con el manifiesto final |
| Vistas modificadas | **19/19** coinciden con los cuerpos previstos y conservan sus propietarios |
| Firmas, permisos y objetos anteriores | Conservados; sin diferencias inesperadas |
| Restricciones anteriores | **1.019** definiciones/estados conservados |
| RLS nuevo | **55** políticas restrictivas y **55** vistas security_invoker |
| Lecturas inertes | Las **55 vistas de ámbito** devuelven exactamente las mismas filas que sus tablas base |
| Resultados de vistas existentes | **19** vistas operativas/financieras con recuentos y fingerprints iguales antes/después |
| Caja | Todos los saldos calculados coinciden antes/después; sin movimientos ni aperturas |
| Datos anteriores | Ningún cambio inesperado en registros operativos, financieros, identidades, permisos, historiales o auditoría |
| Erick y Roner | Identidades, permisos y vínculos protegidos conservados; diferencias Auth limitadas a las renovaciones verificadas |
| Tres accesos QA | Sin retirar, revocar ni modificar; filas app_users/user_roles/user_driver_links intactas |
| Auditoría | **380 registros originales íntegros**, sin revisiones ni operaciones administrativas propias |
| Activación privada | Sin EXECUTE para anon, authenticated o service_role |

Los cambios persistidos son los objetos y metadatos previstos de 0058, sus 401 filas iniciales pendientes y un registro individual de migración. No se reclasificaron ni modificaron los registros operativos existentes.

La compatibilidad del frontend publicado queda comprobada en contratos, permisos, equivalencia de las 55 lecturas inertes y resultados de las 19 vistas existentes, incluidos los saldos. **No se realizó un nuevo inicio de sesión ni una validación visual autenticada**; tampoco se publicó código o se usó una sesión real para ejecutar RPC administrativas.

## Evidencias y límites conservados

Resultados agregados, fuera de Git: `%LOCALAPPDATA%\ELARA\Backups\pre-0058-20261122\0058-inert-execution-safe.json` y `0058-inert-postcheck-safe.json`. Preflight cifrado: `0058-installation-preflight-2026-11-22T14-20-13-790Z.json.dpapi`. Los auxiliares de reproducción contienen instrucciones, nunca credenciales ni valores sensibles. No se creó otro respaldo ni se sustituyó el original.

No se repitió el ensayo integral ni se modificó la fuente validada. No hubo retirada QA, clasificación, apertura cero, activación REAL, operaciones financieras, cambios Auth/sesiones propios, activación de 0057, publicación frontend, commit, push, merge, deploy ni cambio de rama. HEAD continúa en `73068fc7d4ff6044dad4716ac349fcf47c80062c` y se conserva el trabajo local.

**Detención al finalizar esta verificación.** La transición operativa y cualquier fase posterior requieren sus autorizaciones específicas.

