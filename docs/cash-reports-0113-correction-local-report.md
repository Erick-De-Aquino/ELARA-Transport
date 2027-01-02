# 0113 — corrección autorizada de custodia y reservas

**APTO LOCAL para reanudar la publicación mixta autorizada.** Este informe sustituye el dictamen bloqueante en cuanto al defecto corregido; conserva el intento anterior y su evidencia.

El lector administrativo ahora muestra como custodia el saldo contable de cada cuenta no central, descontando las compensaciones de liquidaciones aplicadas que no tienen traslado físico. Las reservas no reducen esa magnitud. La disponibilidad para nuevas rendiciones sigue procediendo del motor de fuentes existente; no se amplía la elegibilidad de efectivo por el hecho de mostrarlo como custodia.

Se distinguen `pending_amount` (custodia económica total), `reserved_amount` y `available_amount`, tanto en el agregado por moneda como en los custodios. Se incluyen las reservas del modelo vigente y las declaradas pendientes del modelo histórico sin duplicarlas. Los desplegables existentes muestran total, reserva y disponibilidad. No se modifican motores de rendición, compensación, pagos, permisos de escritura ni políticas RLS.

| Caso aislado obligatorio | Custodia | Reservado | Disponible | Central | Efectivo total |
|---|---:|---:|---:|---:|---:|
| Inicial | 1.100,00 | 0,00 | 1.100,00 | 0,00 | 1.100,00 |
| Presentada / recibida | 1.100,00 | 520,00 | 580,00 | 0,00 | 1.100,00 |
| Verificada por 520,00 | 580,00 | 0,00 | 580,00 | 520,00 | 1.100,00 |

También se acreditan traslado parcial de 300,00 y diferencia de −220,00, exceso no respaldado diferido sin transferencia, anulación y liberación de reservas, dos rendiciones pendientes por 520,00 y 580,00, rechazo de doble uso, compensación sin traslado físico e idempotencia backend mediante la misma solicitud original. Las anulaciones se prueban mediante los triggers de ciclo de vida ya existentes dentro del fixture; no se ha creado ni se afirma la existencia de una nueva RPC de anulación.

La prueba adicional utiliza exclusivamente la copia PostgreSQL local `network: none` y termina en ROLLBACK. Durante la preparación se corrigieron fixtures que intentaban duplicar un vínculo de conductor o crear una sesión con un actor de auditoría contradictorio; las restricciones nativas rechazaron ambos casos. El replay de pago se ajustó para reutilizar los argumentos originales, en vez de pedir un contexto nuevo de un documento ya pagado. No fueron defectos adicionales del motor y no se relajó ningún control.

Resultados: **57 regresiones afectadas**, **25 comprobaciones nativas del lector**, **23 comprobaciones específicas de reservas/probes** y **20 superficies Chromium** a 390/1440, satisfactorias. Se reutilizan las **22 regresiones de Reportes**, las **11 de workflow**, la compatibilidad nativa previa y **12 escenarios concurrentes existentes** de los escritores 0109, con fuentes sin modificar. No se afirma haber ejecutado carreras económicas paralelas nuevas ni pruebas físicas en móviles. La nueva lectura usa una única sentencia estable/snapshot y no participa en las reservas ni escrituras concurrentes.

Reportes, sus etiquetas de período económico/fecha de pago y la limpieza SETPAY conservan sus hashes aprobados. Se actualizó únicamente el adaptador del simulador para los campos adicionales; no se amplió la herramienta. El SQL aprobado anterior se conserva con su SHA-256 original `bf3f77306404a2bb37b636761d795a9619716d9ec5c05f86fc7a2efcbf37037a` en `cash-reports-0113-correction-evidence/approved-before-correction.sql`.

Hashes nuevos:

- Lector SQL: `7f1ac3f81c3cdc1070a5f1a988498c6e3813114af7d7d11769ec27bb329b345b`.
- Caja JS: `b42d30a5bed864161a4623fe76538644900e10cf456b25e9a60557120012b0f7`.
- CSS: `a77f7ca8be9c4e6938a585ff0a01b1c674631a3b8c126c8cb72845e811ff3f5e`.
- Paquete de 63 recursos: `940d997c3abcbf782c1d85308547748277da9844e060c8e5e78d81e937d64894`.

El manifiesto actualizado conserva `scope: mixed`. El probe declarativo posterior comprueba la igualdad de agregados con búsqueda/página, custodia frente a saldo económico menos compensaciones, desglose individual y separación del período de diciembre respecto de los pagos de enero. Utiliza una sesión nativa autorizada y restaura sus claims SQL; no modifica sesiones productivas ni configura Auth. Fue probado en aislamiento. La configuración oficial de Auth se observó en la página Sessions autenticada, sin cambios.

La ejecución productiva queda sujeta al procedimiento consolidado completo y a sus gates temporales. No se han realizado operaciones económicas de prueba en REAL. El resultado efectivo de respaldo, restauración, COMMIT, Git y despliegue se documentará en el informe consolidado final de publicación.
