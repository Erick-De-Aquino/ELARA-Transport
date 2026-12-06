# Simplificación de Servicios — validación LOCAL

Base publicada: `a3afa406f9ebe903677870b4a65194fcd154d250`. Solo preparación local; no consultas ni escrituras de producción, migraciones, commit, push o despliegue. No se inicia la edición de clientes.

## Diagnóstico del encabezado

`src/css/tables.css` define `.services-list-header` con `position: sticky`, `top: 0` y `z-index: 1`, fondo de superficie. La presentación operativa sobrescribe el wrapper de lista a `overflow: visible` en `responsive.css`: el desplazamiento efectivo ya no corresponde a ese wrapper. En escritorio desplaza la vista `#servicios` dentro del grid de `.app-main`; la cabecera de la aplicación queda fuera de ese tramo desplazable. En móvil, las reglas de altura automática y overflow visible permiten desplazar el documento, y el encabezado de columnas se oculta por el breakpoint existente. No hay un offset coordinado entre los dos modelos de scroll. El encabezado sticky queda encima de las tarjetas al atravesar su posición natural: el `z-index` y el fondo explican el solapamiento, no un error de los datos.

La corrección se limita a `.services-visual-panel .services-list-header`: `position: static`, `top: auto`, `z-index: auto`. Se conservan las columnas y las tarjetas, los contenedores y sus scrollbars. No se modifica la cabecera de la aplicación, ni se cambian encabezados sticky de otros módulos.

## Interfaz

- Se retiran todos los desplegables del listado de Servicios, incluido Conductor cuando hubiera opciones. Permanecen cuatro chips y un buscador general. Los filtros del Dashboard y el motor compartido no se modifican.
- Chips y buscador comparten una barra flex; el buscador aprovecha el espacio restante. En tamaños pequeños se ajustan las líneas sin scroll horizontal. A 320 px los chips ocupan dos filas y el buscador otra, para conservar etiquetas completas y un campo utilizable; desde 768 px caben juntos en el escenario ensayado.
- Se elimina únicamente la presentación del texto «Contratos remotos…». No se cambian los contratos que describía.
- Se conservan clasificación, comparadores, memoria de chip por sesión, paginación de 25, apertura externa y detalle, historial y acciones. La búsqueda sigue siendo anterior a la paginación y reinicia a página 1. Actúa dentro del chip seleccionado.

## Conductor histórico y búsqueda

La vista administrativa de resumen solo ofrece el conductor de una asignación vigente; no basta para buscar un completado por su ejecutor. Se incorpora una lectura por lotes de hasta 100 servicios completados, usando las tablas de asignaciones y cierres ya autorizadas. Se reutiliza sin modificar `getOperationalServiceExecution`, la misma resolución del detalle: exige un único cierre completado, su asignación enlazada inequívoca y finalizada, aceptación y fechas válidas y concordancia con el conductor del cierre cuando existe.

El nombre procede de los conductores/personas autorizados ya cargados. No se usa la última reasignación, un conductor actual ajeno al cierre ni el autor del precio. La identidad acreditada se muestra también en la tarjeta completada y entra en el buscador existente, junto con referencia, cliente, origen y destino. Son nombres actuales de entidades enlazadas históricamente; no se inventa una fotografía pasada del nombre.

Las consultas nuevas están acotadas a los identificadores completados REAL accesibles, antes de paginar; no hay una consulta por tarjeta. Se comprueban generación/vista, contexto y exclusión QA. Cierre ausente/ambiguo, asignación no fiable, persona QA o error de lectura producen «No determinado», sin mantener el nombre de una lectura previa. La carga completa gana dos lecturas por lote (asignaciones y cierres); se conserva el control compartido de paginación y errores. No se modifica RPC, vista, esquema, RLS o permisos.

## Archivos

- `src/js/services.js`.
- `src/css/pages.css`, `src/css/responsive.css`.
- `tests/services-simplification.test.cjs` (nuevo).
- `tests/services-state-chips.test.cjs`, `tests/services-presentation.test.cjs`, `tests/services-closed-history.test.cjs`, `tests/service-presentation-state.test.cjs`, `tests/navigation-load.test.cjs`.
- `tests/services-presentation.visual.cjs`.
- Este informe.

Las pruebas antiguas que dependían de los desplegables se adaptan a chips y búsqueda, manteniendo sus comprobaciones de paginación, estados y acciones. El ensayo del historial recibe ahora un cierre/asignación realistas para acreditar al conductor: ya no basta con un nombre de la vista actual. La prueba de renovación de contexto financiero selecciona Finalizados explícitamente para comprobar las tarjetas reales, en lugar de coincidir accidentalmente con el texto de un filtro aun cuando no había tarjetas.

## Pruebas y evidencias

- Específicas/regresión de Servicios, chips, Dashboard, carga, historial y estados: **114/114 aprobadas** (`temp/services-simplify-specific.log`). Incluyen búsqueda por los cinco campos, conductor histórico distinto de la última reasignación, datos incompletos/ambiguos, QA, fallo de lectura, lotes y respuesta obsoleta.
- Chromium: 34 escenarios existentes ampliados con barra sin selects ni aviso técnico, teclado, scroll del encabezado y zoom. Edición en 320/390/768/1440 px; presentación de listado en 320/390/640/768/1024/1440 px; equivalentes de zoom 125 % y 200 % mediante viewport CSS reducido y factor de dispositivo (no un teléfono físico ni todos los ajustes de zoom nativos de Chrome).
- Scroll: posiciones 0, 120, 600 y 1200 px, usando la vista o el documento según el tamaño. En escritorio el encabezado debe desplazarse con el contenido y quedar fuera de pantalla al superarlo; en móvil permanece oculto como antes.
- Evidencias bajo `temp/services-simplify-evidence/`: `1440-simplified-toolbar.png`, `320-simplified-toolbar.png`, `390-simplified-toolbar.png`, `1440-header-scroll.png`, `1440-header-deep-scroll.png`, `zoom-1.25.png`, `zoom-2.png` y `metrics.json`.
- Suite global completa: **1195/1195 aprobadas**, cero fallos, cancelaciones u omisiones; código de salida 0. Duración: 518467,3975 ms. Comando: `node --test --test-concurrency=2 tests/*.test.cjs`, con los runtimes locales de PGlite/linkedom y SDK fijados. Incluye los 83 archivos `*.test.cjs`, sin exclusiones. Log: `temp/services-simplify-global.log`.

Los ensayos usan respuestas aisladas y PostgreSQL/PGlite local cuando lo requiere la suite. No son verificaciones autenticadas de producción. No se operan servicios reales ni se repiten cobros. Las pruebas nuevas de contacto histórico son de frontend con lecturas autorizadas simuladas, no nuevas pruebas de permisos contra producción; las políticas y los contratos backend no se alteran.

## Límites, inventario y publicación posterior

Sin evidencia histórica fiable no se puede encontrar un servicio por un conductor que el modelo no permite acreditar. Esa ausencia es explícita, no se resuelve adivinando. La lectura adicional puede aumentar el tiempo de carga de colecciones grandes; queda por lotes y con resultados tardíos descartados.

Inventario final y SHA-256: `temp/services-simplify-inventory.json`. Deben conservarse los bytes aprobados y comprobar filtros de Git/checkout antes de un futuro commit; no modificar `.gitattributes` ni configuración global para normalizar otros archivos.

Integridad final: snapshot inicial de **488 archivos**. Solo nueve archivos existentes modificados dentro de este alcance; **479 archivos previos conservan sus bytes**, incluidos los 82 de Supabase y todos los trabajos ajenos preexistentes. Se añaden únicamente la prueba específica y este informe (11 archivos de paquete en total). HEAD permanece en la base indicada y el staging está vacío. `git diff --check` correcto; los avisos de Git sobre una futura conversión LF/CRLF en dos pruebas se registran para la comprobación de bytes previa a una publicación posterior, sin cambiar configuración.

Una publicación futura requiere autorización independiente, preflight contra el commit remoto esperado, revisión del inventario limitado, checkout limpio, paquete y SHA-256 de sus 58 recursos, commit único y Pages success. No requiere migración ni escrituras de negocio. No publicar desde esta intervención.

**Dictamen: APTO en LOCAL para solicitar autorización de publicación.** Sin fallos conocidos pendientes. La evidencia de zoom representa cambios del espacio CSS disponible y escala en Chromium; no sustituye todos los modos nativos de zoom ni dispositivos físicos. No se publica y no se comienza la edición de clientes.
