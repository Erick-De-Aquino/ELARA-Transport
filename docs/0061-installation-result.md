# 0061 — Instalación confirmada; dos cajas pendientes

**Dictamen: INSTALACIÓN PARCIAL CONTROLADA.** Proyecto
`pfdvehcyauoncxeolcjc`, autorización expresa del propietario para fases separadas.

## Fase A completada

Versión registrada: `20261129006100`, nombre
`0061_driver_cash_account_on_create`. COMMIT confirmado el **29/11/2026 a las
12:53:04 UTC (13:53:04 Europe/Madrid)**; comprobación posterior de solo lectura
correcta a las 12:53:07 UTC. No hubo resultado incierto ni repetición productiva.

SHA-256 de `supabase/migrations/0061_driver_cash_account_on_create.sql`:

`fe01ba258fb2beb7f9064bdf7f3a3d97c072de462fd388e153561ecb357f99ff`

Se instaló exactamente ese contenido, registrado íntegramente en `statements`
dentro de la misma transacción. Solo cambian los cuerpos de
`admin_create_driver` y `admin_create_driver_for_existing_person`. Conservan
OID, firmas, respuestas, defaults, propietarios, permisos y atributos. El resto
de las funciones, vistas, triggers, constraints y políticas RLS no cambia.
`provision_driver_cash_account` no fue sustituida.

## Preflight y conexión

- Proyecto confirmado ACTIVE_HEALTHY. 0058, 0059 y 0060 presentes y sus fuentes
  registradas contrastadas con los archivos aprobados. 0061 ausente al iniciar.
- Session pooler 5432, usuario de conexión del proyecto y rol efectivo `postgres`.
  Propiedad de ambas funciones y permiso de escritura del historial verificados.
- TLS del cliente al pooler con CA aprobada, `rejectUnauthorized=true`, nombre
  del servidor comprobado y socket autorizado: equivalente efectivo a verify-full.
  El tramo interno pooler–PostgreSQL informa `ssl=false`; no se ha cambiado esa
  configuración ni relajado la verificación del cliente.
- Respaldo cifrado existente del 26/11/2026: integridad cifrada, descifrado y hash
  de contenido revalidados. Evidencia previa de restauración de 119 tablas correcta.
  Se guardó además evidencia cifrada actual de las definiciones y estado previo.
- Artefacto de reversión disponible y hash verificado:
  `5ea6dbae27ff64139060695740c414af376c9624eabd9fb855d01c1190d1a9b0`.
  No se ejecutó en producción.
- Antes del COMMIT se compararon 79 tablas de negocio, todas las funciones y sus
  permisos, estructura, RLS, vistas, identidades y el historial anterior. Sin DML
  de negocio; únicamente se añadió el registro de instalación autorizado.
- El ejecutor de instalación se ensayó en PostgreSQL aislado en memoria:
  registro transaccional, rollback de definiciones/historial y verificador posterior.
  La migración conserva la validación previa de 870 pruebas globales y 15 nativas.

## Fase B bloqueada y no ejecutada

La conexión SQL tiene rol `postgres`, pero `rls_current_app_user_id()` devuelve
NULL y no hay contexto administrativo de aplicación en esa conexión.
El preflight observó una sesión administrativa registrada vigente; su existencia
no autentica al ejecutor SQL ni autoriza a atribuirle sus llamadas.

No se extrajeron JWT, cookies ni credenciales del navegador, no se fabricaron
claims, no se asumieron roles de aplicación y no se utilizó el rol elevado para
eludir las validaciones. No se realizaron llamadas de provisión, INSERT manuales,
reactivaciones ni operaciones alternativas. La instalación no se revirtió.

| Conductor | UUID de conductor | Caja individual |
|---|---|---|
| Erick / DRV-0012 | `0f61608a-38cc-47f3-9109-d82dbca020ef` | Pendiente; no existe caja |
| Roner / DRV-0013 | `be5d5819-0186-47ba-81ab-c18eea9a8589` | Pendiente; no existe caja |

No hay UUID ni saldo de nuevas cajas que informar. Las dos provisiones deberán
ejecutarse posteriormente mediante un mecanismo administrativo legítimo y
verificable que permita ambas llamadas en la misma transacción. No basta con
dos peticiones RPC independientes desde el navegador para garantizar atomicidad.

## Integridad y cierre

La central REAL `ff9f8909-406c-4e3b-a630-df7c8c274495` permanece activa en EUR,
con apertura y saldo calculado 0,00. Se conservan las 12 cajas QA y sus históricos;
siguen existiendo 13 cajas en total. Ningún movimiento ni traslado de fondos.

Las 802 auditorías funcionales anteriores permanecen idénticas; no se generan
auditorías de provisión. El nuevo registro es exclusivamente el historial de
migraciones. Personas, Auth, roles y vínculos protegidos se conservan. REAL sigue
activo, no hay clasificaciones pendientes y el rollout 0057 permanece vacío.

No se invocó `get_driver_cash_finance_summary()` suplantando sesiones ni se
crearon conductores, servicios o cobros de prueba. La validación de Mis finanzas
corresponde a los propietarios con sus sesiones legítimas cuando tengan caja.

Correcciones visuales locales conservadas, sin modificaciones de frontend,
publicación, git commit, push, merge ni deploy. No se cambiaron de rama ni se
descartaron cambios locales.

Evidencias agregadas sin secretos en `temp/0061-production-preflight-safe.json`,
`temp/0061-production-installation-safe.json` y
`temp/0061-production-postcheck-safe.json`. La evidencia actual detallada está
cifrada en `temp/0061-preinstall-evidence.json.dpapi`.
