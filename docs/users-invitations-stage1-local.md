# Usuarios — etapa 1: invitación administrativa (LOCAL)

## Resultado

APTO LOCAL para solicitar autorización de publicación y preparación remota. No habilitado en producción. No se enviaron invitaciones reales, no se modificaron usuarios ni configuración remota, no hubo migraciones, commit, push ni despliegue.

## Reutilización y cambios

Se reutilizan `users-admin.js`, las RPC 0057 y `user-administration` sin modificar sus contratos ni las fuentes SQL/Edge. Ya implementaban autorización efectiva de Superadministrador, roles administrativos permitidos, confirmación de identidad existente, bloqueo de personas/usuarios incompatibles, recibos idempotentes, reclamación durable de envío y reconciliación sin reenvío automático. El acceso de conductores continúa en 0051.

El paquete local incorpora ahora `accept-user-invite.html` y `js/accept-user-invite.js`: 60 recursos en lugar de 58. No se ha publicado. Se mantienen los controles del empaquetador contra secretos y recursos inesperados.

El callback conserva el bearer, usuario, sesión y proyecto comprobados para establecer únicamente la contraseña de la cuenta invitada. Se mejora el foco inicial y la explicación si la contraseña queda confirmada pero falla el acceso funcional: no muestra detalles técnicos y permite comprobar acceso sin reenviar contraseña. Contraseñas y copias adicionales de tokens no se almacenan por este flujo. La sesión normal de Auth mantiene su mecanismo existente.

## Lecturas remotas realizadas el 08/12/2026

- Proyecto ELARA `pfdvehcyauoncxeolcjc`, ACTIVE_HEALTHY.
- Listado oficial de Edge Functions: únicamente `driver-portal-access` activa, versión 1. `user-administration` no desplegada.
- SELECT de `elara_private.user_admin_rollout`: cero filas; ninguna operación administrativa habilitada.
- GET público de Auth `/auth/v1/settings`: email habilitado, `mailer_autoconfirm=false`, `disable_signup=false`. No se cambió el registro público.
- **No verificados:** SMTP/remitente, entrega, plantilla de invitación, Site URL, allowlist, expiración y política remota de contraseñas. El conector disponible no ofrece lectura de esa configuración; el endpoint público no la acredita. No se obtuvieron secretos ni se enviaron correos de prueba.

## Validación

121/121 pruebas, cero fallos, cero omitidas. Archivos: `users-admin.test.cjs`, `users-edge-0057.test.cjs`, `users-0057.test.cjs`, `accept-user-invite-0057.test.cjs`, `users-presentation.test.cjs`, `pages-package.test.cjs`.

Incluyen permisos efectivos SQL y RLS/ACL de los contratos en PGlite aislado, identidad existente/incompatible, roles, desactivación de capacidades, recibos y auditoría; Edge con dependencias aisladas para doble envío/concurrencia y fallos; callback con SDK real 2.118.0 fijado por SHA-256 y HTTP completamente interceptado. Enlaces inválidos/vencidos/usados, cambios de cuenta, doble clic, respuesta incierta y recuperación de acceso sin una segunda actualización de contraseña. El transporte de correo y Auth se simulan: no se presenta esto como prueba real de entrega ni de producción.

Chromium de Usuarios: 390, 640, 768, 1024 y 1440 px, formularios administrativos y navegación, sin desbordamientos. Evidencia: `temp/users-invitations-stage1-visual.log`. Pruebas: `temp/users-invitations-stage1-tests.log`. No se repitió la suite global.

## Archivos

- `scripts/pages-package.json`
- `src/js/accept-user-invite.js`
- `src/js/users-admin.js`
- `tests/accept-user-invite-0057.test.cjs`
- `tests/users-admin.test.cjs`
- `tests/pages-package.test.cjs`
- Este informe.

Inventario de hashes: `temp/users-invitations-stage1-inventory.json`. Comprobación frente a la instantánea inicial: 501 archivos ajenos conservados byte a byte; SQL 0057 y Edge intactos. `git diff --check` correcto. Git advierte normalización LF/CRLF en dos pruebas: verificar blobs y checkout antes de una futura publicación, sin cambiar configuración global ni `.gitattributes`.

## Secuencia pendiente, requiere autorización

1. Verificar por lectura en configuración de Auth SMTP/remitente, plantilla, expiración y URL HTTPS exacta `https://erick-de-aquino.github.io/ELARA-Transport/accept-user-invite.html`. La plantilla debe usar ConfirmationURL o token_hash con type=invite. No se ha confirmado esa allowlist.
2. Autorizar y publicar exclusivamente el paquete revisado, comprobando bytes del índice/checkout y los 60 recursos públicos; mantener invitaciones deshabilitadas.
3. Configurar y desplegar Edge con JWT y secretos solo en servidor, origen permitido y callback exactos. Comprobar coincidencia de capacidad SQL/Edge y no habilitar las demás operaciones por arrastre.
4. Habilitar únicamente `invite` por el procedimiento privado de 0057 cuando estén verificados correo, Edge y callback. No reinstalar 0057.
5. Realizar una invitación real controlada únicamente con autorización expresa, verificando recepción, contraseña y acceso. Un resultado aplicado confirma identidad y roles, no entrega del correo.

Auth y SQL no forman una transacción distribuida. Ante envío incierto se conserva la solicitud y se reconcilia con la misma clave; no se crea otra ni se reenvía correo a ciegas. El frontend conserva su solicitud pendiente en memoria durante navegación del módulo; una recarga completa pierde esa referencia local, por lo que debe conservarse el identificador de solicitud para recuperación administrativa mediante los recibos del backend. Los enlaces usados o vencidos no se reutilizan; la renovación requiere revisión y autorización, no un botón de reenvío automático. Reutilizar una identidad Auth existente exige confirmación explícita y no implica enviarle una nueva invitación ni restablecer su contraseña.
