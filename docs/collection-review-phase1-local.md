# Cobros pendientes — Fase 1 local (0077)

Estado: **APTO LOCAL**. Fecha: 2026-12-09. No instalado ni publicado.

## Implementación

Migración aditiva `20261209184811_0077_collection_review_cases.sql`.
SHA-256: `b4de128aae68541804cdab36633f5ff4cf2029cb6543b95fd5650269365f9a88`.

- Tabla privada e inmutable `elara_private.collection_review_cases`, un expediente por servicio, con declaración, importe declarado, referencia prevista/definitiva/desconocida, ejecutante, cierre, origen, versión, timestamps, recibo y auditoría. No es una deuda exigible.
- Un trigger sobre los nuevos recibos 0071 crea el expediente atómicamente para impago/parcial. Los pagos parciales efectivamente contabilizados siguen exclusivamente el contrato financiero vigente; no se añade otro pago ni movimiento.
- `driver_defer_service_with_collection_review` permite completar y declarar impago/parcial sin confirmar precio o devengo. El parcial declarado no contabiliza efectivo. `get_driver_collection_review_receipt` reconcilia respuestas inciertas con la misma clave.
- `get_collection_review_cases` pagina lecturas autorizadas. Administración consulta su ámbito; Conductor solamente sus ejecuciones. La tabla privada carece de acceso directo API. Se aplica aislamiento REAL/QA.
- Dashboard conserva sus incidencias y añade una sección separada. CxC muestra «Pendientes de revisión» fuera de sus totales exigibles. Se distinguen siempre recibido declarado y pagos contabilizados.
- El expediente existe desde el COMMIT del cierre. La interfaz consulta al entrar, recuperar foco, recibir el evento administrativo y cada 10 segundos con la pestaña visible. No se implementa una suscripción Realtime ni se promete entrega instantánea entre dispositivos.
- Sin resolución, cobros posteriores, traslados, ampliación de permisos ni backfill histórico. Las funciones históricas y sus recibos permanecen intactos.

## Archivos del paquete

- SQL 0077 y nuevo `src/js/collection-reviews.js`.
- `src/js/service-pricing.js`, `src/js/dashboard.js`, `src/js/receivables.js`, `src/index.html`.
- `scripts/pages-package.json`: añade el recurso; paquete de 61 recursos.
- `tests/driver-quick-close.test.cjs`, `tests/pages-package.test.cjs`.
- Nuevos `tests/collection-review-presentation.test.cjs`, `tests/collection-review-0077.local.cjs` y `tests/collection-review-0077.visual.cjs`.
- Este informe. Inventario SHA-256: `temp/collection-review-0077-final-integrity.json`.

## Validación

- 42/42: cierre rápido y presentación/integración real de Dashboard y CxC; incluye capacidad ausente, incertidumbre, paginación, errores, identidad y refresco seguro.
- 69/69: regresiones de Dashboard, CxC y empaquetado. Total: **111/111**, sin exclusiones dentro de esas suites.
- **14 escenarios PostgreSQL nativos**, PostgreSQL 17.12 en loopback, base desechable y sesiones independientes. Base de contratos hasta 0076. Comprobados precio definitivo, previsto y desconocido; declaración parcial sin pago; rollback por auditoría; recibos históricos; reintentos; concurrencia con claves iguales y distintas; permisos efectivos authenticated/anon; acceso cruzado, REAL/QA e inmutabilidad. Instalación conserva las definiciones anteriores y los datos de las fixtures.
- Chromium **390 y 1440 px**: declaración parcial con precio desconocido/bloqueo fiscal; interacción del formulario y listas separadas, sin contabilizar efectivo ni desbordamientos. Fixtures locales, no verificaciones de producción. Evidencia: `C:/Users/erick/AppData/Local/Temp/elara-collection-review-0077-XqP1Fd`.
- `git diff --check` correcto. **515 archivos ajenos** comparados contra la instantánea inicial, sin diferencias. Migraciones históricas intactas. Sin staging, commit, push ni conexiones de producción.

## Despliegue posterior, sujeto a autorización

1. Preflight vigente, confirmar última migración remota y ausencia de conflictos, respaldo cifrado y restauración verificada, comparación financiera/histórica y hash SQL.
2. Instalar exclusivamente 0077 mediante transacción; verificar permisos, lecturas y conservación de datos sin cierres reales.
3. Publicar después el frontend y manifiesto de 61 recursos, con paquete aislado y hashes de índice/checkout verificados. Comprobar Pages y recursos públicos.
4. Verificación autenticada solo de lectura. Las pruebas de escritura siguen aisladas.

Reversión: volver al frontend anterior y conservar tabla, expedientes y auditoría. No borrar expedientes ni ejecutar automáticamente un down SQL; la retirada del trigger requiere intervención evaluada y autorizada. El frontend antiguo continúa usando 0071; las declaraciones explícitas nuevas generan expediente, sin reescribir cierres históricos.

Pendientes: preflight y respaldo de producción, autorización de instalación/publicación, comprobaciones autenticadas posteriores y teléfonos físicos. La fase no resuelve expedientes: permanecerán pendientes hasta una fase posterior autorizada.
