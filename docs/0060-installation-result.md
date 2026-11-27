# 0060 — Instalación controlada y publicación coordinada

## Instalación Supabase

- Proyecto: `pfdvehcyauoncxeolcjc`, ELARA Transport.
- Versión: `20261127006000`, nombre `0060_driver_settlement_isolation`.
- Fuente: `supabase/migrations/0060_driver_settlement_isolation.sql`.
- SHA-256: `b11a5a2ed4bcc837ecbe8cbf059ca60e08d331f8671c2d4f2b2a4bb9c607a190`.
- COMMIT confirmado: **27/11/2026 15:38:50 UTC / 16:38:50 Europe/Madrid**.
- Transacción individual con la fuente validada, registro único del historial y recarga
  PostgREST; sin otras migraciones, seed o llamadas de negocio.
- Session pooler 5432, rol postgres, TLS verify-full: CA y hostname verificados.
- lock_timeout 5 s, statement_timeout 60 s. Bloqueos NOWAIT antes del cambio y
  comprobaciones repetidas antes del COMMIT. Sin reintentos ni resultado incierto.

Preflight: 0058/0059 y sus hashes coincidentes; 0060 ausente. REAL activo, 0057 desactivada,
identidades/personas/roles y vínculos de los dos propietarios intactos. Accesos QA
inactivos, siete liquidaciones clasificadas QA y cero pendientes de clasificación.
La vista anterior y los contratos/permisos afectados coincidían con las fuentes ensayadas.

Respaldo disponible: copia cifrada externa al repositorio, de 26/11/2026 12:18:33 UTC,
con evidencia de restauración de 119 tablas. Se verificaron nuevamente el hash del cifrado,
descifrado en memoria y huella del dump restaurado. No se afirma que sea una copia nueva
de las sesiones dinámicas del 27/11. No se almacenaron secretos en los informes.

Comprobaciones antes y después del COMMIT:

- Registro único y fuente íntegra coincidentes con el SHA-256.
- Vista idéntica a la obtenida en PostgreSQL aislado, security_invoker=true, fuentes
  elara_scoped y predicado estricto del conductor.
- Columnas, propietario, ACL, funciones, otras vistas, RLS, triggers y constraints intactos.
- Fingerprints de 78 tablas public/elara_private idénticos; incluye registros financieros,
  liquidaciones, clasificación, auditoría, usuarios, roles y vínculos. app_sessions se
  excluye de la comparación de contenido dinámico; no se ejecutó ninguna operación de sesión.
- Atributos estables de Auth idénticos; no se leyeron tokens ni hashes de contraseñas.
- Las siete liquidaciones QA permanecen conservadas; sin nuevos datos operativos.
- Sin identidad, authenticated obtiene cero filas de la vista.
- No había sesiones vigentes de Conductor de Erick/Roner: no se simuló ninguna identidad.
  La comprobación autenticada de sus listados/detalles queda pendiente del propietario.
  El aislamiento A/B, QA y UUID ajenos se verificó en PostgreSQL aislado, además de
  contrastar la definición exacta, RLS y permisos de producción.
- REAL activo; las cinco operaciones administrativas de 0057 continúan desactivadas.

## Código y comprobaciones de publicación

Se incluyen solo el arreglo 0060/driver.js, las cuatro correcciones visuales ya aprobadas,
sus pruebas y documentación. La fuente y fixture local de 0059 se incluyen como dependencias
necesarias para reproducir las pruebas de 0060; no se instala nuevamente 0059.
Las evidencias anteriores ajenas, temporales y respaldos quedan fuera del commit.

Antes de instalar/publicar: **74 pruebas relevantes correctas**, incluidas seguridad 0060,
multirrol, Dashboard, CxC y las seis comprobaciones de empaquetado. Se añaden a la regresión
previa de 107 pruebas y los cuatro escenarios nativos; no se repitió una auditoría general.
El ensayo local del envoltorio individual confirmó el registro transaccional y su rollback.
`git diff --check` correcto.

La publicación y sus huellas se verifican posteriormente contra el commit y paquete
generados. La prueba visual autenticada de Erick y Roner es posterior y no requiere
crear servicios, cobros o liquidaciones ficticias en producción.
