# Modelo económico retrospectivo 0089 — APTO LOCAL

Solo implementación local; ninguna conexión o escritura de producción en esta intervención. No commit, push ni despliegue.

## Cálculo y configuración

- Migración aditiva `20261214190750_0089_retrospective_net_remuneration.sql`; numeración libre comprobada y archivo creado mediante Supabase CLI.
- Reutiliza selección por vigencia, reglas y excepciones de 0046/0058/0086, elegibilidad y bloqueos existentes y primitivas monetarias de 0084/0085.
- Cuatro columnas opcionales en `settlement_rules`: `net_driver_percentage`, `net_output_vat_percentage`, `net_input_vat_percentage`, `net_minimum_margin_percentage`. NULL utiliza los valores de la revisión 0089: interno 35 %, externo 90 %, IVA del modelo 10 %, margen externo mínimo 10 %. Los campos brutos heredados mantienen su significado. La configuración posterior debe ser prospectiva.
- Base: redondeo monetario de precio final / (1 + IVA configurable / 100). Comisión por servicio, nunca sobre efectivo; reutiliza las primitivas NUMERIC v3/v4. Las excepciones individuales válidas tienen prioridad; los derechos individuales congelados conservan su porcentaje y tipo originales.
- Tarjeta, previsualización, generación y validación usan el mismo criterio. Un servicio sin cierre económico 0050 confirmado no entra. Se reutiliza la prueba de ejecución de 0088 para reasignaciones históricas válidas, sin DISTINCT/LIMIT ni elección arbitraria.
- Se conserva en cada nuevo snapshot el importe económico de referencia original, su versión y la diferencia. Los snapshots antiguos no se sobrescriben. El frontend solo amplía la validación del origen de snapshots; no añade fórmulas ni cambia el diseño.

## Consolidados y seguridad

- No se crea automáticamente ningún ajuste, acuerdo, pago ni reserva. No se modifican servicios, cuentas por cobrar, pagos de clientes, custodias ni rendiciones.
- `preview_net_remuneration_adjustment(uuid)` y `record_net_remuneration_adjustment(uuid,text,uuid,text,boolean)` requieren Superadmin y ámbito autorizado. Registro privado inmutable, motivo y confirmación, control de versión, UUID idempotente y auditoría; bloqueos de liquidación/ítem y configuración relevante serializan concurrencia.
- Una diferencia consolidada se registra como ajuste económico separado. El original, los pagos y reservas siguen intactos. «Mi facturación» añade una sola vez el ajuste confirmado al derecho congelado.
- Un ajuste no nulo exige conciliación financiera explícita antes de nuevos pagos de esa liquidación. No implementa descuentos, recuperaciones, compensaciones ni pagos automáticos; ese tratamiento financiero requiere una decisión y procedimiento independientes. El contexto lo indica mediante `requires_separate_financial_reconciliation`.
- El validador heredado de reservas admite ahora v3/v4 además de v2; conserva todos los controles de borrador, identidad, moneda, fuente y cobertura, sin generar movimientos adicionales.
- Helpers y tabla privados sin ACL de cliente. Las lecturas propias derivan identidad de sesión y conservan REAL/QA. No se concede acceso global a conductores.

## Evidencia local

- 25/25 escenarios PostgreSQL nativos: ocho servicios, pagos parciales/completos/impagos, excepción individual, ajuste consolidado, concurrencia/idempotencia, versión obsoleta, confirmación, permisos, ROLLBACK, reasignaciones, generación, rendición y 1.000 valores monetarios para margen/redondeo.
- 61/61 regresiones de presentación/generación v1/v2/v3/v4, incluidos cuatro casos nuevos de origen de política sin acuerdo explícito y rechazo de pruebas incoherentes.
- Respaldo DPAPI verificado de 14/12/2026 16:44 UTC, restaurado en PostgreSQL aislado sin red. Se aplicaron 0088 y 0089 solo dentro de ensayos con ROLLBACK: tres conductores × Día/Semana/Mes. Se conservaron las siete liquidaciones originales, todas QA.
- Erick: ocho servicios de 20 €, base 18,18 €, comisión 6,36 €; total **50,88 €** frente a referencia 56 €. Roner: siete servicios, **70,01 €** frente a 77 €. Yoiker: 0 € en el respaldo. Son resultados de esa instantánea, no una afirmación del estado remoto posterior.
- Inventario y SHA-256: `temp/0089-final-inventory.json`. Evidencias: `temp/0089-restored-result-safe.json`, `temp/0089-historical-impact-safe.json`, `temp/0089-native-tests.log`, `temp/0089-frontend-tests.log`.

## Publicación pendiente de autorización independiente

Revalidar producción y actividad legítima concurrente; generar respaldo fresco cifrado y restaurarlo/compararlo. Publicar primero el frontend compatible con ambas versiones; verificar recursos. Instalar exclusivamente 0089 en transacción con esperas cortas y comparación de contratos/datos originales. Comprobar la RPC propia, previsualización y ámbito sin generar liquidaciones reales. Ante bloqueo o diferencia crítica: ROLLBACK y detenerse, sin reintentos automáticos. Tras COMMIT, cualquier recuperación debe preservar la actividad legítima; no ejecutar un down destructivo.
