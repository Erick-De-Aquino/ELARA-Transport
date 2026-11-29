# Publicación controlada del frontend — 29/11/2026

Alcance autorizado: conservar la acción existente de provisión en la ficha de
Conductores; confirmar conductor y operación antes de enviar; impedir solicitudes
duplicadas; consultar elegibilidad; refrescar la ficha tras confirmación remota;
ocultar la etiqueta superior de los encabezados y priorizar el nombre de persona
o perfil sobre el correo en el saludo del Dashboard.

Se conserva el cliente autenticado, el RPC y los controles administrativos
existentes. Las cuentas inactivas requieren revisión separada. Si falla la lectura
de cuentas no se ofrece provisión, pero se conservan las otras acciones. No hay
provisión al abrir la ficha ni al cancelar. La confirmación del servidor no
sustituye la verificación posterior de cuenta, saldos, movimientos y auditoría.

## Preflight y validación

- Base local/remota: `90142306d90e0cab2c3e771d91f1e6191dbe09fd`, sin divergencias.
- Los 57 recursos de Pages coinciden con esa base antes de publicar.
- Lectura del historial de producción confirma `20261129006100` / 0061.
  Se versiona el SQL ya instalado; no se ejecuta ni se reinstala.
- Migración SHA-256:
  `fe01ba258fb2beb7f9064bdf7f3a3d97c072de462fd388e153561ecb357f99ff`.
- Pruebas relevantes repetidas: 173 PASS / 0 FAIL. Suite global previa de la
  corrección: 878 PASS / 0 FAIL.
- Chrome local: 390, 640, 768, 1024 y 1440 px; 90 comprobaciones de encabezados
  en 12 pantallas administrativas y seis de Conductor, sin desbordamientos ni
  solapamientos. Saludo de persona comprobado con datos locales aislados.
- `git diff --check` correcto.

## Paquete y despliegue

El workflow existente `.github/workflows/pages.yml` publica exclusivamente la
lista autorizada de `scripts/pages-package.json` mediante GitHub Pages. No contiene
pasos SQL, migraciones ni acceso de despliegue a Supabase. No se modifica el
workflow ni la lista de recursos.

Paquete: 57 archivos estáticos. SHA-256 del manifiesto ordenado de archivos
(`source_files_sha256`, incluye ruta, tamaño y hash de cada recurso):
`c8ed5ab2fcd7ebc341ccc2cf8f43e92ad603395246e4fb587dd1cd5668da621b`.

SQL, documentación, pruebas, evidencias, temporales y credenciales quedan fuera
del paquete público. Las evidencias locales ajenas al alcance se conservan.

## Verificación autenticada pendiente

Tras publicar, revisar con sesiones legítimas la ficha de un conductor elegible,
la ausencia del botón para perfiles no elegibles, navegación y selector multirrol,
los encabezados y el saludo personalizado. No pulsar provisión ni realizar
operaciones financieras en esta validación de publicación. La confirmación,
cancelación y solicitudes duplicadas se comprueban en pruebas locales aisladas.

Esta publicación no crea cajas, no modifica datos financieros, Auth, roles o RLS,
no activa 0057 y no ejecuta la migración 0061.
