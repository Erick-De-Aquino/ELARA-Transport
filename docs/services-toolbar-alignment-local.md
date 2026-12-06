# Barra de Servicios: alineación — validación local

Base: `f1c2cf26989772ad71899fcd88a73e1fa9826c6d`.

Se cambia exclusivamente la presentación de `.services-search-toolbar`: buscador primero en el DOM y a la izquierda; chips después, agrupados a la derecha. Se conserva el orden Pendientes, Finalizados, Cancelados y Todos. Flexbox centra los controles y distribuye el espacio disponible, con separación mínima de 16 px. El campo aprovecha el espacio restante y mantiene su nombre accesible «Buscar servicios» mediante una etiqueta visualmente oculta; el placeholder sigue visible. No se altera ningún manejador ni consulta.

Hasta 767 px el buscador ocupa su propia fila y los chips se ajustan debajo; a 320/390 px pueden ocupar dos líneas para conservar las etiquetas. Los estilos se limitan a esta barra. No hay cambios en búsquedas, clasificación, filtros, ordenación, paginación, estados, contratos o módulos ajenos.

## Validación

- 134/134 pruebas pertinentes aprobadas, sin fallos, cancelaciones ni omisiones. Incluyen Servicios, chips, búsqueda e historial, estados, carga/navegación y Dashboard. Log: `temp/services-toolbar-alignment-tests-final.log`.
- 34 escenarios Chromium aprobados, incluyendo presentación a 320, 390, 640, 768, 1024 y 1440 px, modales y navegación de teclado. El orden de Tab es buscador → Pendientes → Finalizados → Cancelados → Todos; se conserva la activación mediante teclado.
- En 768, 1024 y 1440 px: buscador a la izquierda, chips al extremo derecho y diferencia vertical entre centros de 0 px. Anchos del campo: 283,375; 303,375 y 719,375 px respectivamente. En 320/390 px: 231/301 px, con chips debajo. Sin desbordamiento horizontal.
- Zoom equivalente 125 % y 200 %: viewport CSS reducido desde 1440 px y escala de dispositivo 1,25/2, sin desbordamientos. Al 125 % permanece una sola línea; al 200 % se distribuye en filas. Es una prueba Chromium aislada, no una prueba de todos los modos de zoom nativo ni de teléfonos físicos.
- Evidencia: `temp/services-toolbar-alignment-evidence/`, con capturas `1440-simplified-toolbar.png`, `1024-simplified-toolbar.png`, `320-simplified-toolbar.png`, `390-simplified-toolbar.png`, `768-simplified-toolbar.png`, `zoom-1.25.png`, `zoom-2.png` y `metrics.json`.

## Alcance e integridad

Archivos de implementación: `src/js/services.js` (solo markup de la barra), `src/css/pages.css` (solo estilos de la barra). Pruebas: `tests/services-simplification.test.cjs`, `tests/services-presentation.visual.cjs`. Documentación: este informe.

La referencia de integridad previa es `temp/services-toolbar-alignment-before.json`; el inventario final con hashes y resultado de comparación se conserva en `temp/services-toolbar-alignment-inventory.json`. Debe verificarse la conservación exacta de bytes del índice y checkout antes de cualquier publicación posterior.

No se ejecutan migraciones ni operaciones de negocio. No hay commit, push ni despliegue. La suite global de la publicación anterior no se presenta como reejecutada para este ajuste: se han ejecutado las regresiones pertinentes indicadas.

**Dictamen: APTO LOCAL para solicitar autorización de publicación.** Pendiente autorización independiente para publicar; comprobaciones en dispositivos físicos no realizadas.
