# 0110 — Saldo a favor y Pago diferente: informe consolidado local

**APTO LOCAL.** Corregidas las incidencias de la revisión manual. Pendiente de nueva revisión del usuario y autorización de publicación. Todo el trabajo se realizó en local; la referencia 0109 procede de evidencias históricas y de una restauración aislada, no de una consulta nueva a producción.

## Última consolidación de presentación

Intervención exclusivamente de presentación posterior a la validación manual satisfactoria del ciclo: servicio 50 €/efectivo 70 € genera 20 €; segundo servicio 50 € consume voluntariamente 20 € y recibe 30 €. Saldo final 0 €, custodia 100 €, Caja central 0 € e historial vinculado a ambos servicios. Este ciclo se volvió a representar con los componentes reales en Chromium local, sin repetir pruebas económicas nativas.

Se conserva un único botón Cerrar en la cabecera de la confirmación. Las filas verticales reducen margen y espaciado; el detalle administrativo registrado y las observaciones opcionales quedan plegados durante un nuevo cobro. El campo de efectivo se muestra sólo cuando es editable y corresponde al modo elegido. Se distingue «Deuda actual antes del cobro» de «Pendiente tras este cobro» y del importe satisfecho por esa operación. Las referencias de pagos se presentan en filas legibles, con estados y tipos de cuenta en español. Con deuda cero, la apertura muestra exclusivamente el detalle; tras confirmar se retiran de la vista los controles del formulario. No cambia la autorización ni la ejecución de cobros.

El motivo conserva su comportamiento ya validado: visible y obligatorio sólo con pendiente positivo. El historial representa generación con **+** y aplicación con **−**, mediante texto y colores diferenciados; los importes recibidos del backend no se alteran.

Archivos productivos de esta última intervención: `src/js/service-pricing.js`, `src/js/financial-close.js` y `src/css/modals.css`. Además, se actualizan el adaptador de datos del simulador, tres archivos de pruebas y este expediente. SQL, contratos backend, cálculo monetario, DTO, ejecución financiera y validación de recibos permanecen idénticos; las comprobaciones por hash y comparación de sus fuentes se conservan en `presentation-preservation.json`.

Se ejecutaron **140/140 regresiones directamente afectadas**, sin fallos ni omisiones, incluidas tres pruebas nuevas, y **64/64 comprobaciones Chromium** a 390 y 1440 px. La selección administrativa parcial se acciona mediante teclado; se comprueban deuda resultante, referencias, consulta sin formulario con deuda cero, cierre único y el historial de generación/consumo con signos. Las capturas móviles y de escritorio se inspeccionaron visualmente. Las 47 pruebas de liquidaciones/polling ajenas a esta modificación se conservan de la batería anterior de 184; no se suman como nuevas ejecuciones.

No se repiten las pruebas nativas económicas, de autorización o concurrencia: sus fuentes backend, dependencias económicas y resultados permanecen pinados e intactos. Las mediciones anteriores del gesto se conservan para su mecanismo de ejecución, sin presentarlas como una nueva revisión de la interfaz actual. La presentación actual queda cubierta por las 64 comprobaciones nuevas.

## Correcciones y causas

- **Motivo:** el formulario lo mostraba y transmitía aunque no quedase deuda. Ahora se calcula después del saldo aplicado y del efectivo declarado; sólo aparece y es obligatorio con pendiente positivo. Al desaparecer se limpia y se serializa como `null`. Si vuelve a existir deuda, recupera sus validaciones. El backend rechaza motivos ausentes, vacíos o de espacios cuando existe deuda y cualquier motivo residual cuando el servicio queda satisfecho. El motivo coherente queda en el recibo y la auditoría; no se crea una incidencia de revisión por un cobro satisfecho.
- **Desglose:** las tarjetas procedían de la clase compartida de los cierres antiguos. Los componentes de 0110 usan ahora `credit-0110-summary`: siete filas verticales compactas, concepto a la izquierda e importe a la derecha. Los estilos de los demás modales permanecen intactos.
- **Conceptos:** precio definitivo, saldo a favor aplicado, efectivo, total satisfecho, pendiente, exceso generado y saldo restante se muestran por separado. El total satisfecho nunca supera el precio. Se distingue «Efectivo a recibir», «Efectivo declarado» y «Efectivo recibido». El detalle individual de pagos usa «Importe de este pago».
- **Saldo que cubre el precio:** la confirmación indica aplicación de saldo sin recibir efectivo. El importe principal continúa actualizándose al marcar y desmarcar el checkbox; se conserva el botón principal y el flujo sencillo.
- **Consulta posterior:** el título anterior y el mensaje sobre Administración eran incondicionales. La consulta del conductor sin acción disponible muestra «Detalle del cobro». El acceso del portal dice «Consultar detalle del cobro»; no cambia permisos. Con pendiente cero muestra «Servicio completamente pagado»; con deuda muestra «Pendiente de cobro por Administración».
- **Cierre visible:** Pago diferente ocultaba el botón de cabecera y no lo restablecía tras confirmar. La cabecera permanece disponible como único botón Cerrar de la confirmación. Cerrar y volver a consultar no emite una operación económica adicional.

## Contratos modificados dentro de la 0110 inédita

Se conserva la migración `20261229121938_customer_credit_and_different_payment_0110.sql`; no se creó 0111.

El DTO `p_financial` incorpora `reason_code` (texto para deuda; `null` cuando no existe). Su lista cerrada de campos y las validaciones económicas, permisos, versión del saldo, pendiente esperado e idempotencia se conservan. Para el cierre rápido, `p_close.p_payment_reason` debe coincidir con el motivo validado. Se rechazan incoherencias antes de registrar pagos, custodia, saldo o CxC.

`get_service_financial_close_context` añade `collection_summary`, calculado sobre pagos completados autorizados: efectivo físico acumulado, saldo aplicado y exceso generado. No se infiere efectivo a partir del total satisfecho. Conserva la autorización y las políticas existentes; el saldo restante procede del ledger del cliente. El generador determinista mantiene los pins de las definiciones originales de 0109.

El precio, la fiscalidad, la remuneración, las liquidaciones y las reglas de custodia no se modificaron. Las dos tablas privadas, las dos columnas aditivas en pagos y el ledger inmutable de 0110 conservan su modelo. No hay backfill ni modificación de filas históricas durante la instalación. El verificador económico común permanece intacto respecto a la versión local ya validada.

## Escenarios exactos comprobados

Todos los servicios son sintéticos de 50 € en PostgreSQL local sin red. Las columnas muestran el resultado registrado y consultado, no sólo una previsualización.

| Saldo previo | Usar saldo | Efectivo físico / incremento de custodia | Saldo restante | Total satisfecho | CxC pendiente | Exceso generado |
|---:|:---:|---:|---:|---:|---:|---:|
| 100 € | No | 50 € | 100 € | 50 € | 0 € | 0 € |
| 100 € | Sí | 0 € | 50 € | 50 € | 0 € | 0 € |
| 20 € | Sí | 10 € | 0 € | 30 € | 20 € | 0 € |
| 20 € | Sí | 40 € | 10 € | 50 € | 0 € | 10 € |

Se verificaron filas persistidas de pagos, movimientos físicos, CxC, recibos, auditoría, consulta posterior del conductor e historial administrativo del cliente. La repetición de la misma solicitud devuelve el mismo recibo. Los fixtures se revirtieron después de comprobarlos; únicamente la prueba concurrente necesitó COMMIT de filas sintéticas dentro del clon, eliminado posteriormente.

## Validación final

| Grupo | Resultado exacto |
|---|---|
| Frontend y regresiones directamente afectadas en la última presentación | **140/140**, cero fallos y cero omisiones; 47 pruebas ajenas conservadas de la batería anterior |
| Regresiones backend PostgreSQL | **18/18** |
| Reproducción nativa específica de revisión | **5/5 grupos**: cuatro casos económicos y un grupo de seis rechazos de motivos incoherentes |
| Integraciones económicas nativas | **9/9** |
| Autorización nativa adicional | **4/4** |
| Concurrencia nativa | **1 escenario**, dos PID distintos, espera acreditada, rechazo `40001`, una aplicación de saldo y replay administrativo/conductor posterior al COMMIT idéntico |
| Probes de lectura de la instalación local | **2/2** |
| Chromium, componentes reales a 390 y 1440 px | **64/64 comprobaciones**, con teclado y ratón; incluye cuatro casos por ancho, filas verticales, cierre visible y consulta sin escrituras |
| Evidencia anterior del mecanismo del gesto de finalización | **8/8 comparaciones** conservadas para su código de ejecución intacto; no son una nueva prueba visual |
| Publicador común, evidencias reutilizadas | **174/174 pruebas y 10/10 escenarios PostgreSQL**, sin repetir: toolchain, dependencias y verificador económico conservan sus hashes |

Se verificó ROLLBACK exacto del DDL y COMMIT explícito de la instalación aislada; **141 políticas RLS**, roles y membresías preservados. Las tablas privadas no son accesibles directamente por los roles API. Los trece helpers/RPC nuevos conservan propietario postgres, search_path fijo y ACL explícita.

Las nueve integraciones incluyen fallo tardío de auditoría con reversión conjunta, cobro administrativo, CxC, resolución de vencidos, inmutabilidad, cruce REAL/QA rechazado, remuneración/fiscalidad independiente del medio de satisfacción y conciliación con el verificador común. Se conservaron los fingerprints de las filas y columnas originales, las siete liquidaciones QA y las dos compensaciones históricas.

La corrección del portal `driver.js` se limita a una etiqueta de acceso, comprobada contra el archivo publicado. Sus mecanismos de rendimiento no cambian; las ocho comparaciones Chromium se repitieron. Las fuentes de collection-reviews y settlements conservan sus hashes. Los **376 archivos preexistentes** ajenos al alcance permanecen preservados. Se retiraron los **dos clones sin red de esta revisión**; las evidencias anteriores se archivaron antes de actualizarlas.

## Simulador y revisión disponible

```powershell
node scripts/qa/review-customer-credit-0110.cjs --open
```

Abre `http://127.0.0.1:41910/`. Servicios utiliza `service-pricing.js`, `financial-close.js` y los estilos reales; Ficha del cliente utiliza el widget administrativo real de saldo/historial. El simulador sólo sustituye RPC y datos: incorpora el mismo DTO de consulta y no sustituye la presentación por una maqueta.

Escenarios: ordinario, saldo 100 €, saldo 20 €, decimales 40,12 €, saldo cambiado, respuesta perdida, vacío y error. Se retiró una opción residual de precio cero que no tenía muestra propia; un efectivo cero se revisa mediante Pago diferente o aplicación de saldo suficiente. Cambiar explícitamente de escenario reinicia su muestra; navegar o cambiar de perfil conserva el escenario activo y sus resultados. La ficha del cliente requiere Administración/Superadministración.

El servidor escucha en loopback, sirve una lista cerrada y bloquea conexiones mediante CSP. Permite revisar resultados posteriores sin producción. La simulación en memoria complementa las pruebas PostgreSQL de persistencia, permisos, idempotencia, atomicidad y concurrencia; no las sustituye.

## Artefactos, hashes y paquete

Cambios de esta revisión: `src/js/service-pricing.js`, `financial-close.js`, `services.js`, `receivables.js`, la etiqueta de `driver.js`, estilos acotados de `src/css/modals.css`, fuente/generador/SQL de 0110, simulador existente y pruebas afectadas. Se añadieron los cinco grupos nativos de revisión y tres pruebas unitarias. Se actualizan evidencias, recetas, hashes y manifiesto común; no se incorporan cambios ajenos.

- SHA-256 SQL 0110: `11c95e2880d64c477a28e50d882a2528d923acc02a4c70acaccf2bbb6e7418df`.
- SHA-256 paquete: `ac988b00e2768700db154b342d73b2738a5a2a45326175cbfff1cd20f73c361d`.
- Paquete local: `dist/customer-credit-0110-presentation-final`, **62 recursos** verificados individualmente.
- Inventario individual definitivo: `docs/customer-credit-0110-hashes.json`.
- Manifiesto oficial `elara.publication.v1`, alcance `mixed`: `docs/customer-credit-0110-publication.json`.
- Evidencias y certificado: `docs/customer-credit-0110-evidence/`; entradas pinadas en `docs/customer-credit-0110-recipes.json`.

El paquete y los filtros del workflow siguen sincronizados. Simuladores, fixtures, SQL, credenciales, CA, pruebas, informes y herramientas internas quedan fuera del paquete público. El paquete se construyó y verificó sólo localmente.

## Límites y pasos pendientes

No se implementaron devoluciones, retiradas, transferencias entre clientes, caducidad ni edición manual del saldo. Los antiguos mecanismos de reversión siguen bloqueados para cobros 0110 cuyo ledger no puedan conservar; requieren un procedimiento futuro autorizado. Los cobros de terceros 0080/0081 conservan sus permisos y contratos; no obtienen automáticamente facultad para gastar saldo del cliente. Si falla el refresco posterior, se conserva el recibo y se solicita actualizar lecturas; no se inventan importes ni se repite el cobro.

Auth continúa pendiente (`pass:false`). Una publicación futura exige autorización explícita ligada al manifiesto definitivo y las verificaciones temporales del procedimiento común: versión efectiva, Auth, respaldo cifrado reciente, restauración, seguridad, economía, concurrencia, transacción, COMMIT independiente y publicación pública. La preparación local no acredita esos controles productivos. El estado aislado mantiene Cron sin instalar, coordinador mensual y límite de inicio tardío desactivados; no se activó ninguna automatización.

**Conclusión: APTO LOCAL.** Sin acceso a producción, escrituras productivas, operaciones económicas reales de prueba, migraciones remotas, commit, push ni despliegue. Trabajo detenido en el alcance local solicitado.
