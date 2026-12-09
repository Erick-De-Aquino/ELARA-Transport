# Usuarios / Conductores — Etapa 3B local

## Resultado

APTO LOCAL. Entrada «Crear conductor desde usuario existente» en Conductores,
solo Superadmin. Selección de persona/usuario activo, resumen de identidad,
tipo profesional, permiso opcional, observaciones, motivo y confirmación explícita.
Cambiar de identidad desmarca la confirmación. No se muestran UUID Auth.

Reutiliza `admin_create_driver_for_existing_person` (0059), su UUID idempotente
y el ejecutor existente de catálogo. La respuesta JSON se valida contra la persona
seleccionada. Se vuelve a leer la elegibilidad antes del primer envío; los reintentos
inciertos conservan clave y argumentos. Un resultado confirmado solo actualiza lecturas.
No se ejecuta 0051 ni se envían invitaciones: el acceso al portal es una operación posterior.

Se excluyen usuarios/personas inactivos, identidades ausentes o ambiguas, contexto
predeterminado sin rol vigente, fichas profesionales existentes, vínculos anteriores
y roles Conductor revocados/futuros/expirados. Las fichas existentes de los propietarios
quedan excluidas por identidad, no mediante excepciones por nombre.
Los datos privados de Auth no se consultan: 0059 valida su disponibilidad en servidor
y puede rechazar el alta sin crear la ficha. No se intenta reactivar o sustituir identidades.

## Validación

- 123/123 pruebas relacionadas: 9 específicas nuevas, catálogo, Conductores y navegación 3A.
- 5/5 escenarios PGlite existentes de 0059.
- 7/7 escenarios PostgreSQL nativos de 0059, incluidas dos carreras entre conexiones
  independientes (misma solicitud y solicitudes diferentes). Base aleatoria desechable
  en `127.0.0.1:15436`; ejecutor temporal `temp/driver-existing-user-0059-native.cjs`.
  Se comprueban recibos, rollback, permisos y conservación de identidades y finanzas.
- Chromium aislado 390/1440 px: selección, marcar/desmarcar, cambio de identidad,
  reapertura, Escape, alta única simulada, permisos, scroll y ausencia de desbordamientos.
  Las escrituras del ensayo visual se limitan a sus objetos sintéticos; no son pruebas de producción.
- `git diff --check` correcto. 517 archivos preexistentes ajenos conservados por SHA-256.

## Archivos

- `src/js/catalog-admin.js`
- `tests/driver-existing-user-ui.test.cjs` (nuevo)
- `tests/driver-existing-user.visual.cjs` (nuevo)
- Este informe (nuevo).

0059 conserva SHA-256 `78561dcc9128d84d463785471ae63d1ab97441fc27a3465d4126a147c3df280e`.
0051, 0057, SQL histórico, Auth, Edge, permisos y datos reales permanecen intactos.

## Publicación posterior

Requiere autorización independiente para commit/push/Pages y actualización del paquete
público. No necesita migración ni despliegue de Edge. Tras publicar, comprobar solo en
lectura con Superadmin la selección y exclusiones; cualquier alta real y vinculación
0051 necesita autorización expresa y sus propias claves idempotentes.
Sin commit, push ni despliegue durante esta intervención.
