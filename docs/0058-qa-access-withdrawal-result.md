# 0058 — Retirada autorizada de accesos QA

**DICTAMEN: ACCESOS QA RETIRADOS.** Proyecto `pfdvehcyauoncxeolcjc`. COMMIT confirmado el **24/11/2026 a las 12:33:24 UTC**. Verificación posterior terminada a las **12:37:12 UTC**. No ejecutar nuevamente las retiradas.

## Identidades y resultado

| Cuenta QA | Auth ID conservado | app_users ID | Driver ID | Resultado |
|---|---|---|---|---|
| QA Driver A | `ce04f849-83cf-4e97-befe-d1c352e48aca` | `20000000-0000-4000-8000-000000000003` | `30000000-0000-4000-8000-000000000001` | Usuario inactivo, rol Conductor revocado y vínculo cerrado |
| QA Driver B | `a97ed869-c579-49e4-ae5a-28bda8574bef` | `20000000-0000-4000-8000-000000000004` | `30000000-0000-4000-8000-000000000002` | Usuario inactivo, rol Conductor revocado y vínculo cerrado |
| Conductor Prueba ELARA | `380bc29f-df25-4e27-bb9d-ca4115eea919` | `bdfbc093-c962-41e5-a996-0e7d842f9d24` | `c961ef4b-a855-4f64-b1f3-3cd476a108e9` | Usuario inactivo, rol Conductor revocado y vínculo cerrado |

Personas conservadas, respectivamente: `11000000-0000-4000-8000-000000000001`, `11000000-0000-4000-8000-000000000002`, `2d28bae2-4e24-424e-86e2-6f3e33e2d6a1`. Vínculos conservados e inactivos: `31000000-0000-4000-8000-000000000001`, `31000000-0000-4000-8000-000000000002`, `43161a4a-b0b9-4702-a043-fcf6d6e2d0a6`.

Las relaciones Auth → app_users → persons → user_driver_links → drivers se contrastaron por UUID con el manifiesto individual cifrado aprobado. Ninguna coincide con Erick o Roner. No se utilizaron exclusivamente nombres ni correos.

## Preflight y ejecución

- Session pooler 5432, rol `postgres`, TLS con cadena y nombre del servidor verificados mediante `prod-ca-2021.crt`; conexión de escritura con `sslmode=verify-full`.
- 66 hashes locales coincidentes; 169 cuerpos de funciones y 19 vistas coincidentes con 0058 validada. Firmas, propietario, search_path y permisos del contrato comprobados. 0051 consta con versión histórica corta `0051`; 0057 y 0058 constan con `20261120005700` y `20261122005800`.
- La diferencia de cuerpo de la RPC respecto al respaldo anterior corresponde exactamente a la transformación aprobada de 0058; no constituye deriva. Los demás contratos de acceso, revocación, sesiones y auditoría comprobados coinciden.
- Antes de escribir: tres QA activos con un único rol activo Conductor, 781 auditorías, clasificación 399 QA / 2 REAL / 0 pendientes, REAL desactivado, aperturas cero y rollout 0057 vacío.
- Se invocó exclusivamente **public.admin_revoke_driver_portal_access(uuid,uuid,text)** tres veces, con claves distintas, dentro de una sola transacción READ COMMITTED. No se realizaron escrituras directas sobre usuarios, roles, vínculos ni sesiones.
- Contexto de mantenimiento SQL `postgres` vinculado a una sesión existente y vigente de Erick, con bloqueos compartidos sobre identidad, sesión y rol. Claims exclusivamente transaccionales derivados de esa sesión verificada; no se emitió JWT ni se inició o renovó una sesión Auth. El motivo de auditoría declara expresamente este contexto de mantenimiento autorizado.
- Bloqueo asesor de transición `(580058,1)` y bloqueo 0051/control del propio contrato. lock_timeout 5 s y statement_timeout 60 s. Dos bloques de guardas compilados localmente antes de ejecutar.
- Las guardas verificaron antes del COMMIT la retirada de las tres identidades, conservación de todas las 781 auditorías anteriores, seis eventos nuevos esperados, identidades y sesiones ajenas a QA, clasificación y restantes tablas del respaldo. Sin errores SQL, código psql 0 y COMMIT confirmado. Una única ejecución de escritura, sin reintentos.

SHA-256 del payload ejecutado:

`5dd004f159dfe9618134f5c60a0e27304d95921890edd76321d86e2909b00acc`

Claves de recibo: A `ad7f3905-d69f-4d20-afa6-86ae1de66f5e`; B `af67e90a-2ac1-471a-9b63-b932ccfcc6c9`; Conductor Prueba `fa247d9b-ba2e-4e20-b78d-5ce43213a1b3`. Sirven para consultar el resultado, no para repetir la operación.

## Sesiones y garantías

El contrato cerró las cuatro sesiones funcionales QA que aún no tenían ended_at (dos de A y dos de Conductor Prueba). No quedan sesiones QA sin cierre. Se comprobaron **solo mediante SELECT, bajo rol authenticated**, los identificadores de las **13 sesiones históricas registradas**: nueve de A y cuatro de Conductor Prueba. rls_current_app_user_id y rls_current_active_context devolvieron NULL en las trece. B no tenía sesiones registradas; no se fabricó una sesión para probarlo.

El contrato initialize_app_session conserva la guarda que rechaza app_users inactivo antes de crear o renovar su sesión funcional. Se inspeccionó su implementación validada, sin invocarlo en producción. Las tres fronteras de revocación incorporan sus recibos nuevos, por lo que las guardas de 0057 detectan intentos antiguos de revinculación. No se probaron reactivaciones ni invitaciones reales.

**Esto retira el acceso funcional a ELARA, no las credenciales de Supabase Auth.** Las cinco identidades Auth siguen conservadas. No se borraron ni revocaron sesiones Auth, refresh tokens ni contraseñas; un token Auth podría seguir siendo criptográficamente válido, pero no satisface las guardas operativas de ELARA. No se hizo prueba de login desde navegador con cuentas QA.

## Integridad y estado final

| Elemento | Resultado |
|---|---|
| Usuarios operativos activos | Solo dos: Erick y Roner |
| Erick | Auth `f76fbd6c-f77d-49a5-8a4e-b2f02671a690`; activo, Superadministrador y Administrativo; una sesión app vigente al corte |
| Roner | Auth `08fe9ff9-4f09-4d35-820f-5568f8414b99`; activo, Superadministrador; ninguna sesión app vigente al corte, sin cierres ni cambios efectuados sobre sus sesiones |
| Personas, conductores y referencias históricas | Conservados; las 401 filas de dominio coinciden con sus digests aprobados |
| Clasificación | 399 QA, 2 REAL, 0 pendientes; sin cambios |
| Finanzas, saldos e historiales | Filas y agregados coincidentes con el respaldo; sin movimientos compensatorios |
| Auditoría | 380 originales + 401 de clasificación conservados; 3 cambios de rol y 3 recibos 0051 añadidos; total 787 |
| REAL / aperturas | Desactivado / cero |
| 0057 | Las cinco operaciones nuevas continúan desactivadas; rollout vacío |
| Frontend | Sin publicación ni cambios; firmas, permisos y contratos de lectura conservados |

Las variaciones Auth respecto al respaldo siguen limitadas a renovaciones legítimas verificadas de las dos identidades protegidas, con linaje de tokens y atributos estables comprobados en memoria. Los cierres QA esperados se verificaron separadamente, sin exigir igualdad de los campos dinámicos de sesión.

## Incidencias del verificador

No hubo fallo de la transacción remota. Después del COMMIT, un comparador local intentó tratar un cierre QA autorizado como renovación Auth y falló al buscar una sesión correlacionada. Se completó la comprobación mediante otro procedimiento exclusivamente de lectura que separa ambos casos. También se corrigieron dos supuestos del verificador: motivos NULL al filtrar auditoría histórica y ausencia de sesiones de B. Ninguno motivó reintentos de escritura ni cambios de contratos.

Evidencias agregadas sin secretos en la carpeta privada del respaldo y en temp ignorado por Git: `0058-qa-withdraw-execution-safe.json` y `0058-qa-withdraw-result-safe.json`. No se guardaron valores de tokens, contraseñas ni cadenas completas. El respaldo principal original permanece intacto; el segundo externo sigue pospuesto por decisión del propietario.

No se abrieron cajas, activó REAL, reclasificó información, activó 0057, modificó Auth ni publicó frontend. Sin commit, push, merge, deploy ni cambio de rama. Detener aquí; las fases posteriores requieren autorización separada.
