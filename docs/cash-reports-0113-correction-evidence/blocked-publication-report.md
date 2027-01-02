# Publicación controlada 0113 — informe consolidado

**Resultado: BLOQUEADO antes de intervenir en producción.**

La revisión de las condiciones de publicación identificó un defecto funcional en el lector aprobado: el efectivo reservado para una rendición presentada desaparece temporalmente del total mostrado de custodia, aunque todavía no existe transferencia a Caja central. No es una incidencia auxiliar del publicador.

## Integridad del expediente aprobado

Se ejecutó exclusivamente la preparación sin conexión del procedimiento oficial:

```powershell
node scripts/publication.cjs plan --manifest docs/cash-reports-0113-publication.json
```

Resultado satisfactorio de pines, dependencias y certificado reutilizable. Manifiesto `elara.publication.v1`, `scope: mixed`, SHA-256 `8aae9a2c0b3db535da64da60061de74089d4365bd741a8656d36f4c2d4b34027`. Se preservan las evidencias de las 78 regresiones, 25 comprobaciones PostgreSQL, 20 superficies Chromium y 11 comprobaciones del workflow; no se repitieron esas baterías.

Esas evidencias no cubrían la conservación del total de custodia durante una rendición pendiente. Su integridad criptográfica no acredita esa condición adicional. El dictamen local anterior queda superado para autorizar el despliegue por el defecto demostrado en este informe.

## Causa raíz y reproducción específica

La migración aprobada `20270101225245_cash_reports_read_0113.sql` calcula el pendiente del conductor sumando `elara_private.driver_cash_available.available_amount`. La vista existente define:

```text
disponible = importe original − importe reservado − importe aplicado
```

Ese disponible sirve para evitar reutilizar fuentes ya reservadas. No equivale al efectivo que sigue pendiente de rendir cuando una rendición está presentada pero aún no verificada. El nuevo agregado de Caja confunde ambas magnitudes.

Se ejecutó una única comprobación adicional con el contrato oficial `create_driver_cash_remittance`, sólo en una copia PostgreSQL restaurada con `network: none`, dentro de una transacción revertida. No se modificaron el SQL aprobado, el frontend, el simulador ni las evidencias anteriores.

| Magnitud de la muestra aislada | Antes | Tras presentar la rendición |
|---|---:|---:|
| Custodia mostrada por el lector 0113 | 1.100,00 € | 580,00 € |
| Caja central | 55,00 € | 55,00 € |
| Importe reservado | 0,00 € | 520,00 € |
| Movimientos de Caja existentes | 69 | 69 |

La rendición queda en `submitted`, por 520,00 €, con 24 fuentes. No hay movimientos de transferencia, pero desaparecen 520,00 € del total mostrado. Se confirma así el incumplimiento de la condición explícita de publicación. Estos importes pertenecen únicamente a la copia aislada; no describen los saldos actuales de producción.

Evidencia: `docs/cash-reports-0113-publication-evidence/pending-remittance.json`. Reproducción: `tests/cash-reports-0113-pending-remittance.local.cjs`. Resultado: `defect_reproduced: true`, `requirement_pass: false`, `rollback_confirmed: true`. Se verificó la restauración de los recuentos anteriores y la ausencia del lector 0113 después del ROLLBACK.

## Estado del procedimiento y producción

| Etapa | Resultado |
|---|---|
| Verificación local de hashes/evidencias | Superada |
| Comprobación adicional de rendiciones pendientes | Fallida; defecto funcional confirmado |
| Consulta nueva de versión productiva / Auth | No iniciada |
| Respaldo fresco cifrado / restauración para publicación | No iniciados |
| Preflight productivo / DDL / COMMIT | No iniciados |
| Commit Git / push / workflow / despliegue | No realizados |
| Verificación pública posterior | No procede; no se ha publicado |

No hubo conexiones productivas, escrituras económicas REAL, cambios de históricos, sesiones, permisos, RLS o automatizaciones. No se atribuye al estado productivo actual una versión o unos saldos obtenidos de una captura antigua. La versión de partida declarada sigue siendo backend 0112; no se ha instalado 0113 mediante esta intervención.

Los escenarios anteriores de búsqueda/paginación, separación de período económico y fecha de pago en Reportes y limpieza de descripciones SETPAY conservan sus evidencias locales pinadas. No se presentan como nuevas verificaciones productivas: el procedimiento se detuvo antes de esa fase.

## Corrección necesaria para reanudar

El lector debe distinguir el efectivo pendiente de rendir de la disponibilidad para nuevas reservas. Debe conservar en custodia los importes reservados sin transferencia, descontar correctamente las operaciones aplicadas y evitar duplicidades cuando la rendición se verifica o cancela. Es una corrección funcional del contrato de lectura; no se aplicó bajo la autonomía limitada a incidencias auxiliares inocuas.

Antes de reanudar será necesario autorizar esa corrección local mínima, acreditar los estados de rendición pertinentes con regresiones específicas y actualizar los hashes del artefacto afectado, su evidencia, manifiesto y paquete si corresponde. No requiere perfeccionar ni ampliar el simulador. Después, la publicación deberá empezar por los controles temporales completos del procedimiento mixto: versión y Auth vigentes, respaldo fresco cifrado, restauración aislada, seguridad, permisos, RLS, integridad económica, migración transaccional y verificación pública.

**Conclusión: BLOQUEADO por desaparición temporal de custodia en una rendición pendiente. Producción no intervenida; artefactos funcionales aprobados intactos.**
