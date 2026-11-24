# 0058 — Ensayo integral sobre respaldo restaurado

Instalación posterior: [0058 completada en modo inerte](0058-installation-result.md) el 22/11/2026, versión `20261122005800`. Este documento conserva la evidencia del ensayo previo; no autoriza ni ejecuta la transición REAL.

Fecha: 22/11/2026. **APTO para solicitar autorización de instalación inerte de la versión local corregida.** Ensayo finalizado a las **13:40:59 UTC**; comprobaciones adicionales a las **13:41:27 UTC**. No autoriza ninguna fase en producción.

**Cero conexiones a producción en esta intervención.** PostgreSQL 17.6 en contenedor desechable, network=none, sin puertos publicados y Cron desactivado. Acceso por socket interno. El respaldo original se conservó cifrado fuera de Git. No hubo correos, cambios remotos, activación de 0057, commit, push, deploy, cambio de rama ni descarte de trabajo.

## Resultado comprobado

| Fase | Resultado |
|---|---|
| Restauración | **116/116 tablas** coinciden con recuentos y fingerprints; **1.019 restricciones originales** conservan definición y estado. |
| Rol | Base propietaria postgres, SET ROLE postgres efectivo, helper operation_scope_enabled propiedad de postgres con EXECUTE para su propietario. El instalador rechaza supabase_admin con 42501 antes de escribir. |
| Instalación | Artefacto transaccional, registro único **20261122005800**, fallo inyectado revierte DDL e historial; reinstalación rechazada. |
| Instalación inerte | enabled=false, **401 pending**, ninguna apertura, datos originales intactos y 0057 apagada. |
| Clasificación | **399 QA y 2 REAL** en dominio. Fallo parcial revierte la clasificación; clasificar no activa REAL. |
| Accesos QA | **3 revocaciones 0051** e idempotencia correctas. Accesos/vínculos inactivos y claims locales antiguos rechazados. Antes de fixtures nuevos quedan únicamente **Erick y Roner activos**. Las 5 cuentas Auth copiadas se conservan como evidencia. |
| Apertura | Central REAL nueva a **0,00 EUR**, central QA suspendida sin trasladar importes; recibo idempotente y rechazo de payload distinto. Los **13 movimientos originales** no reciben compensaciones. El cambio de digest exige revisar de nuevo la central QA antes de activar. |
| Activación | Rechaza precondiciones incompletas y repetición. Ambos propietarios acceden al contexto REAL; **55 políticas restrictivas** y **55 vistas security_invoker** verificadas. |
| Finanzas iniciales | Servicios, cobros, CxC, gastos, liquidaciones, movimientos y fuentes QA excluidos. Saldo central REAL inicial **0,00 EUR**; caja de conductor nueva también abre en cero. Todas las cajas REAL tienen apertura cero. |
| Consultas | RPC de gastos, liquidaciones, rendiciones y discrepancias devuelven cero QA. RPC de movimientos muestra exclusivamente los dos movimientos REAL de fixtures posteriores. Ninguna de las 55 vistas muestra origen QA/pending. |
| Conservación | Cadenas Auth/app_users/persons, roles y sesiones originales protegidas sin cambios. **380 auditorías originales** conservadas por ID/digest; las nuevas son trazas locales del ensayo. |
| Dinero QA | **30 EUR applied y 170 EUR reserved** intactos, con contribución REAL cero. No se liberan reservas ni se compensan saldos históricos. |
| Noviembre/diciembre | Servicio local creado en noviembre de 2026 y programado para **5/12/2026**, distinguiendo registro de programación. |
| Ejercicios | Límite Madrid **31/12/2026 23:00 UTC** continuo. Cobro parcial REAL de 40 EUR, deuda de 60 EUR y cobro de la misma deuda en enero de 2027: sin duplicarla ni reiniciar caja. Central pasa de 0 a 60 por el cobro, no por el cambio de año. |

El conductor/cuenta adicional posterior al corte es un fixture exclusivamente aislado para recorrer servicios y cobros. No contradice los dos accesos iniciales protegidos ni se propone crearlo en producción.

## Incidencias y correcciones

**42501 resuelto:** el intento anterior creó helpers como supabase_admin, incompatibles con las funciones 0051 cuyo propietario es postgres. Se recreó desde respaldo y se instaló como postgres. No se ampliaron GRANT ni se modificaron 0051/0057.

**42803 encontrado y corregido:** get_admin_cash_remittances dependía de agrupar solo por la PK de una tabla; la vista filtrada no hereda esa dependencia funcional. La corrección localizada añade **14 columnas ya seleccionadas** al GROUP BY, sin cambiar joins, filtros, fórmulas, importes, firmas ni permisos. Regresión: listado no vacío durante estado inerte y vacío tras activar REAL. Se repitieron ensayo desde respaldo limpio y pruebas. Retirar esas 14 líneas del SQL nuevo recupera exactamente el hash anterior, demostrando el alcance.

**Limitación de auditoría:** un COUNT completo bajo RLS existente excedió 60 segundos en la copia, también sin JIT y tras ANALYZE local. Esa política y sus helpers no se reescriben por 0058; no se atribuye el timeout a la migración ni se presenta como resuelto. Se comprobó acceso RLS acotado y conservación íntegra de las 380 filas por digest con el verificador privilegiado local. No se alteraron contratos para evitar el límite.

La CHECK realtime.messages.messages_payload_exclusive ya estaba NOT VALID en el respaldo. Se conservó exactamente su definición/estado; no es una anomalía nueva ni se validó para hacer pasar la comprobación.

## Manifiesto y huellas vigentes

Propuesta individual, **no aprobada automáticamente**: **418 QA, 11 REAL, 394 ESTRUCTURALES, 454 HISTÓRICOS PROTEGIDOS, 0 PENDIENTES; total 1.277**. Las 11 filas REAL pertenecen a dos identidades. Solo 401 filas de dominio se clasifican por RPC; no se envían Auth, configuración ni auditoría. Criterios: confirmación del propietario, UUID y dependencias, nunca nombres/fechas aislados.

| Artefacto | SHA-256 |
|---|---|
| Manifiesto individual cifrado, sin cambios | 95f555990d49054f008693a137686b8738f733ccbd303d09741aac556c011301 |
| SQL 0058 corregido | 57cf8aaf96abf4e1fd0e68cf93a0a74f1b4661dab786b7917f158b16beb0e4b6 |
| Manifiesto local actualizado expresamente | d888e804b62771f88c6662cd63b6437b816e2606be244ad910c1b502f8b082cc |
| Artefacto transaccional con guarda postgres | c6c7e33375e1e585ea7cf7a2a1fef21662b724a716f36b58b05651f42196825b |

Por la corrección demostrada, estas huellas **sustituyen expresamente** el SQL anterior dce09bd61c4d6f693db77db7e9e2e7ca530635ca0c5fa9a90b3509ec6c4e36ff y el artefacto anterior 8bf66473d0b20ccd7d67ff6bdc6821a962c688ccc2664429c531adcf07d7fa53. No reutilizar aprobaciones de esas versiones para la nueva.

## Validaciones y límites

- **1.091 comprobaciones** del ensayo restaurado, sin fallos finales; incluyen cotejos individuales de filas, no 1.091 escenarios independientes.
- **1.036 comprobaciones adicionales**, incluidas 1.019 restricciones originales, pins de 169 cuerpos de funciones, permisos, vistas/RLS y RPC de lectura.
- **6 pruebas específicas correctas**, con **54 comprobaciones internas PGlite**, incluidas las dos regresiones de rendiciones; **835 pruebas globales correctas**, 0 fallos y 0 omitidas, repetidas después de corregir.
- SQL, 59 migraciones previas y 6 fuentes verificables contra manifiesto. git diff --check correcto.

Auth se emula con claims y sesiones nuevos en la copia, sin usar contraseñas/tokens originales ni llamar a Auth real. No acredita JWT criptográficos, correo, Edge, CDN ni login de navegador contra la restauración. Las fechas futuras utilizan parámetros del contrato; no se cambió el reloj ni se fingió una ejecución real en diciembre.

El segundo respaldo externo queda **POSPUESTO por decisión expresa del propietario**. No se inventó destino ni se afirmó recuperación independiente de DPAPI. El principal se restauró de nuevo satisfactoriamente; conserva dependencia del perfil Windows. No bloquea solicitar instalación.

## Secuencia posterior y recuperación

1. Autorizar el nuevo SQL/artefacto/versión; preflight inmediato de proyecto, TLS verify-full, postgres, dependencias, ausencia de 0058, hashes y deriva. Actualizar respaldo y comparar manifiesto antes de escribir.
2. Instalar solo el artefacto, en una transacción con historial y límites de bloqueo; verificar inercia y conservación. No ejecutar otras fases por autorización implícita.
3. Con autorización propia: clasificar, retirar los tres accesos QA por 0051 y preparar central REAL cero; revisar el nuevo digest de la central QA. Clasificación y retirada se ensayaron en ese orden; ninguna activa REAL y ambas deben completarse antes del sellado.
4. Activar REAL como postgres en transacción separada y verificar con lecturas, sin fixtures en producción.
5. Publicar frontend compatible solo con autorización independiente y ventana sin actividad hasta validación autenticada. El cliente anterior conserva lecturas QA mientras 0058 está inerte; el nuevo bloquea paneles durante preparación. No abrir actividad real en fases intermedias.

Instalación y clasificación con fallo inyectado revierten su transacción; apertura tiene recibo idempotente. Ante COMMIT incierto, consultar estado antes de reintentar. **No hay contrato de desactivación tras sellar:** no cambiar enabled manualmente. Restaurar exige autorización, conservar deltas y coordinar accesos/frontend; puede reactivar QA y no revierte Auth/SMTP/Edge/CDN externos.

Procedimiento: [0058-execution-procedure.md](0058-execution-procedure.md). Evidencias agregadas y auxiliares de reproducción en %LOCALAPPDATA%\ELARA\Backups\pre-0058-20261122, fuera de Git; datos individuales cifrados. El contenedor y sus volúmenes fueron retirados tras guardar evidencia; se confirmó su ausencia. **No queda bloqueo técnico demostrado para solicitar instalación inerte; producción permanece sin modificaciones.**

