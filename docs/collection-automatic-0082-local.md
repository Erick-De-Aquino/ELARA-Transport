# Finalización y CxC automática — 0082 local

Estado: APTO LOCAL. 12/12/2026. Solo implementación y pruebas aisladas; sin conexiones de producción, migraciones remotas, commit, push ni despliegue.

## Corrección

La finalización conserva separadamente la declaración explícita unpaid/partial y la decisión de aplazar precio/contabilización. No interpreta defer ni un importe cero como una declaración ausente. El botón de información pendiente conserva una selección explícita; si hay un importe escrito sin selección, exige aclararlo antes de continuar. Un precio desconocido no se convierte en precio cero ni en servicio gratuito.

Toda solicitud nueva pasa por `driver_close_service_collection(jsonb,text,numeric,text)`, tras verificar capacidad 0082. Contexto desconocido o backend anterior bloquean el envío. El servicio/ejecutante, asignación, versión, precio previsto, hora de confirmación, autorización y cierre operativo siguen validados por 0071/0077. No se asignan roles ni facultades administrativas generales. Los sobres inciertos anteriores conservan sus RPC, argumentos y claves originales; los nuevos consultan `get_driver_collection_close_receipt` antes de reenviar.

Migración aditiva creada con el CLI, siguiente número libre local verificado: `20261212203627_0082_collection_review_automatic_receivable.sql`.
SHA-256: `36c02a4c2bd4ea272a894b7db284bbbde2f65c37f2e24aeb347871838ddc6b93`.

## Coordinación financiera

- Tres tablas privadas con RLS, sin acceso directo API e inmutables: activación de automatización por expediente, eventos de evaluación y recibos del cierre coordinado. No hay backfill. Solo una nueva inserción válida 0077 activa la automatización.
- Impago/parcial ordinario: 0071 conserva finalización fiscal y cierre 0050; su trigger 0077 crea el expediente. El coordinador vincula la CxC producida por 0050 y registra resolución automática compatible con 0078, sin otro pago ni movimiento.
- Precio provisional/desconocido: expediente inmediato, sin deuda exigible. La declaración parcial no contabilizada permanece diferenciada de los pagos reales.
- Confirmación posterior de precio: un trigger acotado a la transición a finalized reevalúa exclusivamente expedientes activados después de 0082. Si el impago y saldo son inequívocos, utiliza el writer 0050 con unpaid/importe cero y autorización real del operador para crear una CxC. No se elude el control administrativo de la RPC general de creación de CxC.
- Requiere precio definitivo, devengo/política fiscal existentes, saldo coherente, pagos/allocations/entradas conciliados y ausencia de CxC históricas ambiguas. Recibido declarado distinto de pagado, pagos previos sin vínculo al cierre y otros conflictos conservan revisión pendiente con motivo explícito.
- La resolución automática se registra aparte; el expediente y sus recibos 0077 no se reescriben. El historial 0078 muestra la resolución y Dashboard sustituye la revisión pendiente por seguimiento de la deuda, sin sumar dos veces.
- `get_collection_review_automation(uuid[])` expone motivos de bloqueo mediante lectura autorizada. Conductores solo consultan sus ejecuciones; Administración su ámbito. REAL/QA se valida en backend.

No se modifican cuerpos históricos 0050/0071/0073/0077–0081. No se acreditan declaraciones diferidas como efectivo. El parcial ordinario únicamente usa el pago confirmado del contrato 0050 existente. Rendiciones, comisiones y liquidaciones no participan en el coordinador.

## Seguridad y límites

Bloqueos por solicitud y filas de servicio/finanzas/CxC/expediente; unicidad de expediente, CxC reconciliada, resolución y recibo. Clave repetida con otro payload se rechaza; fallo de auditoría revierte todo. Las claves distintas concurrentes no cierran dos veces el servicio. Una confirmación tardía por conductor no espera un bloqueo de custodia en orden inverso: si está ocupado, conserva revisión con `financial_operation_in_progress` y permite la revisión administrativa existente. No se fuerza la operación ni se ejecutan reintentos de fondo.

El precio posterior debe confirmarse por el contrato fiscal vigente. El expediente no solicita formularios fiscales ni aporta evidencia inventada. No se puede automatizar como deuda el efectivo parcial todavía no acreditado: requiere el circuito 0079 ya disponible. No se rectifican pagos ni se reprocesan SRV-000031/REC-000006/PAY-000024 o cualquier cierre histórico.

La disponibilidad del expediente es atómica con el cierre; otras pestañas mantienen el mecanismo existente de actualización por evento/foco/consulta periódica de diez segundos, sin prometer entrega Realtime instantánea.

## Validación

- 70/70 pruebas afectadas: declaración, capacidad, versiones, errores, doble clic, respuestas inciertas, replay 0071/0077 sin reinterpretación, Dashboard/CxC, motivos y separación de importes.
- 17 escenarios PostgreSQL nativos 17.12, base desechable en 127.0.0.1:15436, conexiones concurrentes independientes: conservación de todas las definiciones/datos previos al instalar; históricos excluidos; impago/parcial; precio previsto/desconocido; precio posterior por Administración y Conductor; pagos previos y contradicciones; recibos, rollback, claves iguales/distintas, permisos efectivos, REAL/QA; custodia del ejecutante sin entrada central adicional; comisiones/rendiciones/liquidaciones intactas.
- Chromium local 390/1440: selección parcial seguida del antiguo recorrido defer, impago con precio desconocido, CxC confirmada, información pendiente sin declaración, reapertura y secciones separadas sin desbordamientos. Regresión del cierre rápido: ocho tamaños y doce escenarios, incluidos teclado, scroll, precio modificado, respuesta incierta y controles.
- Paquete de 62 recursos inspeccionado y compilado localmente; sin cambios de CSS, sistema visual, Auth o Edge. Hashes e integridad final en `temp/0082-final-inventory.json`. Índice Git vacío y diff --check correcto.

## Publicación posterior — autorización independiente

1. Verificar backend base, numeración libre remota, hashes, dependencias y respaldo fresco cifrado/restaurado; ejecutar preflight financiero vigente.
2. Instalar exclusivamente 0082 transaccionalmente. Verificar RPC, triggers, permisos, RLS y huellas históricas/financieras sin escrituras de negocio. La instalación no crea expedientes ni resoluciones históricas.
3. Publicar únicamente el paquete inventariado, después del backend. Verificar bytes del índice/checkout, Pages y los 62 recursos; la lista del manifiesto no necesita nuevos recursos.
4. Verificación autenticada de lectura; cualquier cierre real requiere autorización separada. No usar SRV-000031 como fixture ni reconstruirle una declaración.

Antes de COMMIT, rollback ante fallo. Después, preservar todos los registros nuevos; no borrar historia mediante un down. Volver al frontend anterior mantiene sus contratos, pero recuperaría el recorrido defer ambiguo: una reversión operativa requiere evaluar ese riesgo y los nuevos triggers, sin retirarlos automáticamente.
