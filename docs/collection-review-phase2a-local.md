# Cobros pendientes — Fase 2A

**APTO LOCAL**, 9 de diciembre de 2026. Sin cambios remotos, commit, push ni despliegue.

## Alcance implementado

Siguiente numeración local libre: **0078**, creada mediante Supabase CLI.
Archivo: `20261209195243_0078_collection_review_basic_resolution.sql`.
SHA-256: `14a6988f821c66c74bcaa0d1391a109238bacfe4522ffd1396f79412b5ff4fbd`.

La tabla privada `collection_review_resolutions` conserva una resolución terminal por expediente, motivo, actor, versión 2, referencias a CxC/pagos existentes, huella de argumentos y recibo. Es inmutable, con RLS y sin acceso directo API. El expediente 0077 y sus recibos permanecen intactos. El estado visible se deriva de la resolución, sin reescribir la declaración.

RPC nuevas: `get_collection_review_resolution_context`, `resolve_collection_review_case`, `get_collection_review_resolution_receipt`, `get_collection_review_resolution_history` y `get_collection_review_resolution_states`.

- **Confirmar deuda:** requiere precio definitivo, saldo positivo y ausencia de pagos pendientes de conciliación. Reutiliza `create_receivable_from_service`, incluida su autorización administrativa y unicidad de CxC activa. Vincula los pagos ya contabilizados sin repetirlos.
- **Vincular pagos:** Superadmin, saldo cero y pagos acreditados. Solo guarda referencias existentes; no recibe importes ni receptores para crear dinero.
- **Sin deuda:** Superadmin, precio definitivo con saldo y pagos cero, declaración sin efectivo y sin conciliación pendiente. Un saldo positivo no se perdona mediante un motivo. Si la deuda ya se pagó, se utiliza «Vincular pagos contabilizados».
- Precios provisionales/desconocidos, pagos pendientes y diferencias entre CxC activa y saldo financiero bloquean las decisiones correspondientes. No se añaden pasos fiscales al modal ni se finalizan precios automáticamente.

Las RPC exigen contexto y sesión administrativa vigentes y visibilidad REAL/QA concordante con el origen del expediente. Administrativo puede confirmar deuda porque ya tiene ese permiso en el contrato de CxC; no puede usar los otros resultados. Conductor no accede a resolución ni historial administrativo.

El escritor usa READ COMMITTED, bloqueo de solicitud y orden servicio → finanzas → CxC → expediente. La versión esperada incluye la declaración, finanzas, pagos, CxC y resolución. Un reintento idéntico recupera el resultado; argumentos distintos o una versión obsoleta se rechazan. Fallos de auditoría revierten también la CxC creada.

## Interfaz

Dashboard y CxC reutilizan `collection-reviews.js`, con un mismo modal, datos precargados, decisión, motivo y confirmación obligatoria. No hay campos fiscales, de importe nuevo o custodia. Las resoluciones confirmadas salen de pendientes y permanecen en historial. Los totales de deuda siguen siendo exclusivamente los financieros.

Una respuesta incierta conserva UUID y argumentos en sessionStorage por sesión/contexto. La reapertura comprueba recibo o estado terminal; no genera una segunda operación. Un error de lectura no se presenta como lista vacía. Con backend 0077 ausente de las RPC nuevas se conserva la consulta y no se ofrecen acciones de resolución. El refresco visible sigue siendo cada 10 segundos y al recuperar foco/evento administrativo.

## Pruebas

- **75/75** pruebas específicas y regresiones: nuevas resoluciones, presentación previa, cierre rápido, CxC y empaquetado. Las expectativas previas de llamadas se ajustaron para distinguir la nueva lectura de estados de la paginación original.
- **14 escenarios PostgreSQL nativos**, versión 17.12, base desechable en loopback. Incluyen instalación conservando definiciones/datos anteriores, CxC nueva/existente, pago parcial previo, vinculación de pagos saldados, precio provisional/desconocido, cero sin deuda, versiones, permisos Administrativo/Superadmin/Conductor/anon, QA, permisos efectivos authenticated, inmutabilidad, rollback de auditoría y sesiones concurrentes con claves iguales/distintas.
- Chromium **390/1440 px**: confirmación obligatoria, marcar/desmarcar, cerrar/reabrir, respuesta incierta y recibo sin segunda escritura, historial solo lectura, Escape/devolución de foco y ausencia de desbordamiento. Se corrigió el foco inicial del modal de solo lectura al detectar ese fallo con teclado.
- Evidencia visual final: directorio temporal indicado por `tests/collection-review-0078.visual.cjs`. Son fixtures locales, nunca operaciones de producción.
- `git diff --check` correcto, índice ordinario vacío; **526 archivos ajenos intactos** por SHA-256. Inventario: `temp/0078-final-inventory.json`. Migraciones históricas, frontend ajeno y cambios locales preexistentes conservados.

## Archivos

Modificados: `src/js/collection-reviews.js`, `tests/collection-review-presentation.test.cjs`.
Nuevos: SQL 0078, `tests/collection-review-0078.local.cjs`, `tests/collection-review-0078.test.cjs`, `tests/collection-review-0078.visual.cjs` y este informe.
El manifiesto conserva **61 recursos**: se reutiliza el JS existente.

## Publicación posterior

Requiere autorización independiente. Confirmar versión remota 0077 y numeración libre, hashes, respaldo cifrado/restaurado e integridad histórica/financiera. Instalar exclusivamente 0078 mediante transacción y verificar contratos/permisos sin resoluciones reales. Publicar después el frontend aislado; comprobar Pages, 61 recursos y lecturas autenticadas.

Sin resoluciones registradas puede revertirse el frontend conservando el backend aditivo. Si ya hay resoluciones, no volver a una interfaz 0077 que las mostraría pendientes: preparar una interfaz compatible de solo lectura. Nunca borrar resoluciones/CxC ni hacer down automático.

Quedan fuera los pagos nuevos, efectivo omitido, cambios de custodia, anulaciones, rectificaciones financieras y permisos de cobro posterior de Fase 3. No se han probado cierres o resoluciones en producción ni teléfonos físicos.
