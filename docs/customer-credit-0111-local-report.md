# 0111 — Informe consolidado tras revisión manual

**APTO LOCAL. Pendiente de revisión visual final y autorización expresa de publicación.**

31/12/2026, Europe/Madrid. Sin acceso a producción, migraciones remotas, operaciones económicas reales, commit, push ni despliegue. La referencia de producción 0110 procede del expediente histórico, no de una consulta nueva.

## Causas y correcciones

| Incidencia | Origen | Corrección |
|---|---|---|
| Modal largo y acciones fuera de vista | Presentación productiva: separaciones amplias y acciones en el flujo desplazable | Espaciado compacto, método/cuenta en dos columnas, cabecera estable y footer adhesivo dentro del modal. Un único scroll interno; formulario sin scroll propio. Conserva toda la información económica |
| Referencias `SC-UUID` | Backend real de 0111; el simulador reproducía su concatenación | Referencia operativa persistida, única y asignada con el numerador central existente `public.next_human_code('SC')`. UUID internos y relaciones intactos |
| Botones inválidos con apariencia activa | Frontend real: faltaba estilo `:disabled`; descongelación genérica rehabilitaba controles antes de recalcular | Opacidad/cursor explícitos y recálculo de validez al descongelar. Motivo visible, asociado al importe mediante `aria-describedby`. Bloqueo ante vacío, cero, inválidos, insuficiencias, procesamiento y solicitudes pendientes |
| «Asociado al cobro» en devoluciones | Plantilla productiva del historial | Texto neutro «Movimiento de efectivo asociado», conservando signos, referencias, responsables, fechas, notas y saldos |
| Cuenta receptora con efectivo cero | Frontend productivo: selector administrativo siempre visible. El contrato de 0110 ya admite cuenta nula | Se oculta, deshabilita y deja de exigir con efectivo cero. El envío utiliza cuenta nula. Con efectivo real se exige cuenta válida. Conductor conserva su cuenta/custodia implícita |
| Reconfirmación sobre datos obsoletos | Frontend productivo: un rechazo por versión mantenía el formulario anterior y exigía corrección manual adicional | Relectura y aviso explícito. No hay ejecución automática. Si hubo envío rechazado, sólo se descarta después de comprobar `not_found` en el recibo; resultados confirmados o ambiguos conservan su clave |
| Intento de un escenario aparecía en otro | Exclusivo del simulador: IDs de servicio fijos y caché del cierre conservada por seguridad | Cada reinicio explícito de muestra crea UUID nuevos. Navegación y perfil conservan las identidades activas. No se vacía la caché productiva para satisfacer el simulador |
| Representación de pagos de efectivo de cero | Exclusivo del simulador | Sólo se representan pagos físicos positivos; la aplicación de saldo tiene su registro propio. Se exponen movimientos y recibos para comprobar ausencia de efectivo ficticio |

La reproducción Chromium del escenario concurrente mostró en el DOM un intento previo recuperado en una muestra nueva, acreditando la colisión de IDs. Los escenarios finales se seleccionan con ratón/teclado en el selector real, no mediante llamadas internas.

## Ampliación backend justificada

Se revisó la migración 0111 todavía no publicada: `supabase/migrations/20261230192544_direct_customer_credit_0111.sql`. Añade `human_code` al recibo privado, con unicidad y formato `SC-000001`, y lo utiliza en recibo, historial y descripción económica. No se truncan UUID ni se renumeran históricos.

El prefijo SC no estaba utilizado en las migraciones existentes. Se registra de forma perezosa dentro de la primera operación genuina, mediante `ON CONFLICT DO NOTHING`, y se asigna con el numerador central y su bloqueo de fila. La instalación no altera filas de contadores ni datos económicos. Contador y operación son transaccionales: rollback revierte ambos; replay conserva referencia sin consumir otro número. El agotamiento de seis dígitos rechaza la operación, sin reciclaje ni ampliación silenciosa.

No se cambia retrospectivamente ninguna referencia de 0110. La migración original publicada permanece intacta: `11c95e2880d64c477a28e50d882a2528d923acc02a4c70acaccf2bbb6e7418df`.

## Arquitectura y garantías conservadas

Se reutilizan `customer_credit_movements_0110`, su saldo por secuencia, historial y aplicación a servicios. `customer_credit_operations_0111` contiene recibos, no otra cartera. Ingresar aumenta pasivo del cliente y Caja por igual; devolver reduce ambos. Un movimiento físico por operación, sin servicio obligatorio.

Se conservan los contratos `get_customer_credit_management_context_0111`, `manage_customer_credit_0111`, `get_customer_credit_operation_receipt_0111` y el historial ampliado de 0110. El backend económico de 0110 y sus permisos no se modifican. La aplicación íntegra utiliza sus registros existentes; efectivo cero no crea movimiento de Caja o custodia. La parcial dirige sólo el efectivo real a Caja administrativa/central o a custodia del conductor según el flujo.

Permanecen importes exactos, atomicidad, auditoría, idempotencia, inmutabilidad, límites de saldo/efectivo y orden de bloqueo cuenta/saldo compartido con 0110. Administración y Superadministración autorizadas; Conductor denegado para gestión directa. Responsable, sesión Auth vigente y perfil se derivan en backend; no existe selector ni identidad arbitraria del frontend. No se crean ingresos por servicios, CxC, remuneraciones o liquidaciones por gestionar saldo.

El cierre comprueba también deuda y precio mostrados frente a la lectura anterior al envío. Un cambio rechaza antes de crear la nueva solicitud. Las carreras detectadas por backend se reconcilian consultando el recibo. Un error ambiguo conserva el intento; nunca se interpreta cualquier error como permiso para crear otro.

## Pruebas y evidencias finales

| Grupo | Resultado | Evidencia en `docs/customer-credit-0111-evidence/` |
|---|---:|---|
| Backend económico 0111/0110 | 30/30 | `backend-result.json`: ingresos, devoluciones, aplicación posterior, importes, auditoría, inmutabilidad y rollback tardío |
| Seguridad adicional | 8/8 | `security-result.json`: tipos JSON, otra identidad, recibos, revocación y ausencia de sesión Auth |
| Concurrencia PostgreSQL | 5/5 | `concurrency-result.json`: devoluciones, replay, ingresos, servicio y salida de Caja ajena; conexiones independientes y bloqueantes nativos |
| Nuevas pruebas nativas | 4/4 | `review-native-result.json`: códigos consecutivos/únicos y replay estable; ingreso 100/devolución 40/saldo 60; aplicación íntegra administrativa y de conductor sin efectivo; rollback del contador |
| Unitarias y regresiones afectadas | 69/69 | `unit.txt`: cuenta nula con efectivo cero, cuenta obligatoria con efectivo real, contexto obsoleto, 0110, historial, paquete y workflow |
| Chromium real | 36/36 | `browser-result.json`: 390 y 1440 px, confirmaciones, inválidos, insuficiencias, doble pulsación, respuesta perdida, navegación/perfil y reconfirmación |
| Esquema y seguridad | Correcto | `schema-result.json`: rollback DDL exacto, 141 políticas preservadas, roles/membresías intactos y tabla privada protegida |
| Publicador común aislado | APTO LOCAL | `publication-local-result.json`: respaldo cifrado local, restauración equivalente, rollback/COMMIT aislados y 63 recursos loopback |

Verificaciones específicas en Chromium:

- Ingreso de 100 €, devolución parcial, bloqueo por importe superior al saldo y por efectivo insuficiente, con motivo y botón deshabilitado.
- Saldo 100 €, servicio 50 €, aplicación 50 €, efectivo 0 €, pendiente 0 €, saldo restante 50 €, sin cuenta exigida ni nuevo efectivo, en Administración y Conductor.
- Aplicación parcial de 20 € a un servicio de 50 €: 30 € reales a Caja en Administración o a custodia en Conductor, con un único recibo.
- Cambio después de presentar el formulario y entre lectura previa/escritura: ninguna aplicación en el primer intento, valores actualizados y segunda confirmación independiente; ambas carreras, perfiles y tamaños.
- Footer accesible también a 600 px de altura y un único scroll interno. Capturas revisadas en `visual/`.
- Escenarios mediante selector real; nuevas identidades sólo al reiniciar muestra. Navegar o cambiar de perfil conserva saldos y recibos.

Los datos sintéticos confirmados existen únicamente en contenedores desechables sin red ni puertos. Los demás casos nativos terminan en rollback. El ensayo usa exclusivamente `node scripts/publication.cjs local`, mediante el adaptador de pruebas existente ampliado para elegir copia/paquete. Workflow simulado y recursos locales: no acredita Auth vigente ni controles temporales productivos.

Se reutilizaron restauración, arnés, migración original y utilidades de 0110. Al cambiar la migración 0111 se ejecutaron nuevamente las regresiones económicas, de seguridad y concurrencia afectadas. No se repitió la batería general del publicador, cuyo código permanece intacto. Los intentos previos se conservan; expediente anterior en `temp/customer-credit-0111/review-20261231-before` y resultados finales pinados en el expediente actual. El fallo inicial del nuevo test nativo fue una referencia del arnés a una tabla inexistente, corregida utilizando el esquema real; no un defecto del contrato.

## Archivos y hashes

Código productivo de esta revisión: migración 0111, `src/js/customer-credit-management.js`, `src/js/financial-close.js` y `src/css/modals.css`. Simulación: sus dos ficheros `scripts/qa/*customer-credit-0111*`. Pruebas: ampliaciones de `browser.cjs` y `publication-local.cjs`; nuevos `review-native.cjs` y `review.test.cjs`. Expediente: informe, manifiesto, resultados, capturas, receta, certificado y hashes.

| Artefacto | SHA-256 |
|---|---|
| SQL 0111 | `b25497cac6b9d12f6826f370f359238d9d4e70ea6e4d376ae339e70e9738579b` |
| Gestión de saldo JS | `3e3b78d8fc045be30480fa031767964b104bc8806eff8f85a6211d9960e7ba58` |
| Cierre financiero JS | `669ae0efb8ccfe223b18e41404403cfd829fd3758256aadad0e7f0ee110b3474` |
| CSS de modales | `c5dcc3d7764b02fce292b4dc83aa587febc4573aef91bfa78f5ff3eb0b4d8372` |
| Paquete de 63 recursos | `d18ca2fdedc271c0c7d480a3c7997a867415e622a7b5bdeb16a6742db0432956` |

Inventario individual: `docs/customer-credit-0111-hashes.json`. Recursos: `docs/customer-credit-0111-evidence/public-package.json`. Certificado vigente: `certificate-review-20261231.json`; el certificado inicial se conserva sólo como histórico. Manifiesto oficial mixto: `docs/customer-credit-0111-publication.json`, validado con `node scripts/publication.cjs plan --manifest docs/customer-credit-0111-publication.json`, sin conexión. Simuladores, pruebas, fixtures de 0111, documentos y credenciales siguen fuera del paquete. Los módulos mock preexistentes de 0110 se preservan dentro de su alcance previo.

Se mantienen los cambios ajenos preexistentes. El auxiliar `scripts/qa/publication-preflight-policy.cjs` conserva su modificación anterior a 0111, pinada sólo como dependencia. Antes de un commit futuro debe reconciliarse expresamente su situación Git; no se incluye aquí como cambio nuevo ni se revierte.

## Simulador y pendientes

```powershell
node scripts/qa/review-customer-credit-0111.cjs --open
```

Dirección: `http://127.0.0.1:41911/`. Escenarios: cero; saldo/Caja 100; Caja insuficiente; excedente de servicio; cambio entre confirmaciones de gestión; saldo cambiado al confirmar servicio; cambio antes de registrar servicio; respuesta perdida; vacío; error de lectura. Para los dos escenarios de servicio, abrir Servicios, usar saldo y confirmar: la primera confirmación muestra valores actualizados y la siguiente requiere seleccionar/confirmar de nuevo.

Navegación y perfil conservan el estado; cambiar explícitamente el escenario o recargar reinicia su muestra. Escucha sólo en loopback y CSP `connect-src 'none'`. Permite comprobar resultados posteriores sin conexión productiva; no sustituye pruebas nativas de permisos, sesiones ni bloqueos.

Pendientes: revisión manual final, autorización de publicación, controles temporales productivos completos con respaldo fresco y Auth vigente, y tratamiento fiscal de anticipos con gestoría. No se introducen decisiones fiscales. Se conserva el ámbito previo para clientes REAL activos/nuevos, sólo Efectivo y Caja central. No se activan automatizaciones ni se inicia otra mejora del roadmap.
