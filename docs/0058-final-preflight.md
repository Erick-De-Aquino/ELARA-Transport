**Actualización 24/11/2026: ACCESOS QA RETIRADOS**, COMMIT confirmado a las 12:33:24 UTC; [resultado y garantías](0058-qa-access-withdrawal-result.md). Clasificación 399 QA / 2 REAL / 0 pendientes intacta. REAL desactivado, aperturas cero y 0057 desactivada. No repetir retiradas. Las indicaciones anteriores sobre retirada pendiente son históricas.

# 0058 — Preflight final y propuesta de clasificación

**Estado vigente: CLASIFICACIÓN COMPLETADA**, 399 QA / 2 REAL / 0 pendientes; [resultado](0058-classification-result.md). 0058 sigue instalada con REAL desactivado. Retirada QA, aperturas, activación y publicación no se han ejecutado ni están autorizadas. Los recuentos y condiciones del preflight de abajo se conservan como evidencia histórica.

Instalación anterior: versión `20261122005800`, COMMIT del 22/11/2026 a las 14:21:16 UTC. El bloqueo de las 13:56 UTC se resolvió demostrando rotaciones legítimas de Auth; [resultado de instalación](0058-installation-result.md).

Resultado posterior y dictamen vigente: [ensayo integral del 22/11](0058-integral-rehearsal.md). El propietario autorizó repetirlo con `postgres`, corregir fallos locales dentro del alcance y pospuso expresamente el segundo respaldo externo. El dictamen condicionado de abajo conserva la evidencia del preflight remoto; no es autorización de instalación.

**Actualización final: APTO para solicitar instalación inerte**, tras completar el ensayo y corregir localmente la agrupación de rendiciones. Usar exclusivamente las nuevas huellas del informe de ensayo y del procedimiento; no los hashes históricos del corte remoto de abajo.

**Dictamen: APTO CON CONDICIONES para solicitar autorización de instalación inerte. No está autorizada ninguna escritura.** No equivale a aprobar la clasificación, retirar accesos, abrir caja, activar el ámbito o publicar frontend. Estos hitos requieren aprobaciones y comprobaciones separadas.

Corte remoto: **22/11/2026 12:24:07 UTC**, proyecto `pfdvehcyauoncxeolcjc`. Solo lecturas en `REPEATABLE READ READ ONLY`, Session pooler 5432 y TLS con cadena y nombre verificados contra `prod-ca-2021.crt`. No se llamó a Auth para iniciar, renovar o cerrar sesiones. Se conservaron la rama `main`, HEAD `73068fc7d4ff6044dad4716ac349fcf47c80062c` y todos los cambios locales anteriores.

## 1. Manifiesto propuesto

Recuentos de las **116 entidades**, incluidas las vacías, y criterios en [0058-classification-counts.json](0058-classification-counts.json). Los identificadores, claves, fingerprints de filas y relaciones están exclusivamente en el manifiesto **cifrado fuera de Git**:

`%LOCALAPPDATA%\ELARA\Backups\pre-0058-20261122\0058-classification-preflight-2026-11-22T12-24-07-928Z.json.dpapi`

SHA-256 cifrado: `95f555990d49054f008693a137686b8738f733ccbd303d09741aac556c011301`.

| Clasificación propuesta | Registros | Criterio / tratamiento |
|---|---:|---|
| QA | **418** | Confirmación del propietario sobre la actividad ficticia, UUID previamente verificados y relaciones. Conservar historia; separar de operación real. |
| REAL | **11** | Registros de las **dos** cadenas protegidas: 2 Auth, 2 identities, 2 app_users, 2 persons y 3 asignaciones de roles. No son once personas. |
| ESTRUCTURAL | **394** | Catálogos/configuración/metadatos: 306 registros de migraciones y 88 de configuración/catálogos/buckets. Preservar. |
| HISTÓRICO PROTEGIDO | **454** | 380 auditorías, 42 app_sessions, 8 historiales de parámetros, 4 sesiones Auth, 16 registros de renovación y 4 de seguridad MFA. No reclasificar económicamente. |
| PENDIENTE | **0** | No quedan filas sin criterio de origen en este corte, sujeto a aprobación del propietario. |
| Total | **1.277** | Una categoría de inventario por registro; no ejecutar este inventario como SQL. |

**Traducción al contrato:** solo las **55 tablas de dominio** entran en `operation_origin`: **399 QA y 2 REAL**, estas últimas las personas protegidas. El enum del contrato es `pending/qa/real`; **ESTRUCTURAL e HISTÓRICO PROTEGIDO no se envían a la RPC de revisión**. Los otros 19 QA son 15 registros de identidad/acceso de las tres cuentas de prueba y 4 consumos privados de efectivo derivados de movimientos QA. Tampoco se insertan como filas de origen de dominio.

Resumen por entidad operativa; las entidades vacías aparecen individualmente en el JSON:

| Entidad | QA | REAL |
|---|---:|---:|
| persons | 14 | 2 |
| companies / customers / drivers / vehicles | 1 / 4 / 11 / 10 | 0 |
| vehicle_documents / driver_vehicle_assignments | 40 / 10 | 0 |
| services / service_assignments | 16 / 18 | 0 |
| service_status_history / closures / cancellations / driver_progress | 40 / 13 / 2 / 7 | 0 |
| service_events / locations / passengers | 33 / 32 / 9 | 0 |
| service_financials / price_components | 15 / 12 | 0 |
| service_payments / payment_allocations / financial_status_history | 9 / 9 / 9 | 0 |
| receivables / allocations / status_history | 3 / 1 / 4 | 0 |
| cash_accounts / movements / remittances / remittance_items | 12 / 13 / 4 / 3 | 0 |
| cash_discrepancies / driver_cash_source_allocations | 1 / 6 | 0 |
| expenses / expense_status_history | 3 / 5 | 0 |
| settlements / settlement_items / settlement_status_history | 7 / 7 / 13 | 0 |
| driver_settlement_overrides / incidents / incident_events | 1 / 1 / 1 | 0 |

No se dedujo origen por fecha, nombre, email ni ausencia de marcadores QA. Las 14 personas QA están relacionadas por FK con conductores/clientes ficticios; las otras dos se justifican por sus cadenas Auth/app/person protegidas. No hay dependencias REAL → QA o pendientes en el grafo propuesto comprobado. Los datos operativos se justifican por la confirmación expresa del propietario, no por una inferencia técnica de que sus importes parezcan de prueba.

Los maestros QA no se proponen reutilizar. Sus índices únicos siguen existiendo aunque las filas queden ocultas: no se deben inventar identificadores reales para esquivar colisiones. Si se desea reutilizar un conductor, vehículo, cliente o persona de ese conjunto, hay que detenerse **antes del sellado**, revisar sus dependencias y volver a aprobar el manifiesto.

## 2. Identidades y dependencias protegidas

- **Erick:** se confirmó coincidencia exacta de los identificadores Auth, app_users y persons ya documentados; cuenta activa y dos roles vigentes: Superadministrador y Administrativo.
- **Roner:** misma comprobación de la cadena documentada; cuenta activa y un rol vigente: Superadministrador.
- **QA Driver A, QA Driver B y Conductor Prueba ELARA:** tres cadenas Auth/app/person conocidas, tres roles conductor y tres vínculos de portal. Propuesta futura: retirar **acceso operativo** mediante `admin_revoke_driver_portal_access` de 0051, con tres claves idempotentes y motivos aprobados. No se ejecutó.

0051 inactiva el vínculo, revoca el rol conductor, inactiva el app_user sin otro rol y termina sus sesiones de aplicación de contexto conductor. **No borra ni deshabilita la cuenta Auth ni revoca todos sus tokens Auth.** La aplicación/RLS exigen app_user activo, rol/contexto vigente y app_session válida, por lo que conservar el registro Auth no equivale a conservar acceso operativo. El ensayo debe verificar este rechazo incluso con un JWT antiguo de prueba aislada. No se activan operaciones de 0057 para conseguirlo.

Las FKs de auditoría a Auth/app_users/drivers son `RESTRICT`; las 380 filas y todos sus actores se preservan. Los historiales financieros y registros QA tampoco se borran. Tras las futuras revisiones habrá **nuevas** auditorías justificadas; debe compararse el conjunto original por UUID/digest, no exigir que el contador total siga siendo 380. Repetir una revisión puede añadir otra auditoría aunque el origen final sea el mismo: ante respuesta incierta, leer primero el estado y no reenviar a ciegas.

Las cadenas financieras incluyen cobro → aplicaciones → recibible/finanzas/servicio, movimiento → caja/remesa/fuentes, y liquidación → componentes/asignaciones/finanzas. Consumos privados y vistas de cobertura se conservan; sus lecturas se apoyan en los movimientos del ámbito correspondiente. Las asignaciones QA y sus unicidades no se convierten en disponibilidades reales.

## 3. Preflight técnico realizado

| Comprobación de lectura | Resultado |
|---|---|
| SQL 0058 e integridad de entradas, versión previa al ensayo | SHA-256 histórico `dce09bd61c4d6f693db77db7e9e2e7ca530635ca0c5fa9a90b3509ec6c4e36ff`; **65 hashes** coincidentes en ese corte. Sustituido expresamente después por la corrección local GROUP BY documentada, no por una deriva remota. |
| Historial remoto | 59 migraciones; 0057 instalada, 0058 ausente; dependencias hasta 0056 conservadas. |
| Objetos que creará 0058 | Sin conflictos de nombres detectados. |
| Funciones sustituidas | **169/169 cuerpos previos coinciden** con sus hashes aprobados. |
| Vistas sustituidas | **19/19 definiciones previas coinciden**. |
| Esquema/seguridad frente a copia restaurada | Sin cambios en columnas, relaciones, índices, triggers, rutinas, políticas, roles/membresías y propietarios comparados. |
| RLS de las tablas de ámbito | Las **55** tienen RLS habilitado. 0058 añade SELECT restrictivo, no sustituye la autorización existente. |
| Nuevas funciones privilegiadas | `search_path=pg_catalog`; revisión/apertura exigen propietario protegido y contexto Superadministrador; activación privada sin EXECUTE para anon/authenticated/service_role. Las firmas/ACL previas se conservan por CREATE OR REPLACE. |
| Data API | GET anónimo de perfil `elara_scoped` rechazado con **406/PGRST106**: no está expuesto actualmente. Repetir después de instalar; no añadirlo a los esquemas expuestos. |
| 0057 | Registro de rollout vacío: las cinco operaciones nuevas siguen desactivadas; cuerpos protegidos sin cambios frente al respaldo. |
| Vigencia del respaldo | **116/116 recuentos/fingerprints sin diferencias** respecto a la instantánea respaldada; metadatos también coincidentes al corte de este preflight. |

Los nuevos controles no conceden permisos mediante la interfaz. Las vistas `security_invoker` y las políticas conservan las comprobaciones del usuario; las lecturas `SECURITY DEFINER` del negocio se delegan en las vistas de ámbito. Un cliente privilegiado `service_role` no debe usar tablas brutas para un informe real: su capacidad de omitir RLS sigue siendo una propiedad de servidor, no un permiso para el navegador. El portal actual usa RPC con el JWT del usuario para operaciones de dominio; no se cambió su Edge Function.

**Instalación inerte:** los registros se inventarían pending y `enabled=false`; las lecturas backend conservan el ámbito anterior. No crea cuentas, revoca accesos, aplica pagos ni activa 0057. Los escritores anteriores siguen funcionando: **no existe un cerrojo global de mantenimiento en la fase inerte**. Modificar una fila invalida su revisión; el sellado vuelve a comprobar snapshots y grafo. Por eso la ventana sin operaciones es obligatoria.

**Atomicidad e idempotencia:** el SQL tiene BEGIN/COMMIT y límites de bloqueo/consulta. Los pins abortan ante deriva; una segunda instalación no es un no-op, falla por objetos existentes. La apertura tiene recibo idempotente y rechaza payload distinto; la activación rechaza repetición. El registro de versión **no está dentro del SQL fuente actual**: el artefacto individual deberá colocar SQL y registro de historial en la **misma transacción**, sustituyendo únicamente el envoltorio externo al construirlo, sin alterar la fuente aprobada. No ejecutar el SQL y después registrar la versión en otra transacción.

No se ha generado ni ensayado aquí ese artefacto individual de instalación. Propuesta de versión, aún por aprobar: **`20261122005800`**. Deben fijarse su SHA-256, guardas de dependencias/versión y verificación posterior antes de una ejecución remota; no usar `db push` genérico. Ante COMMIT incierto se consulta historia y objetos antes de cualquier reintento.

## 4. Caja y periodos

**Apertura acordada: 0,00 EUR para toda caja real.** Las 12 cajas actuales son QA; ninguna se reclasifica REAL con sus movimientos. La apertura prepara **una nueva central** por el contrato 0058 y suspende la central QA activa sin modificar sus importes. Su actualización cambia el digest y la deja pendiente: hay que revisar otra vez esa fila QA antes de sellar. La nueva central queda REAL por el recibo autorizado; tampoco se crea un ingreso compensatorio.

Las cajas de nuevos conductores se provisionan con cero mediante el contrato existente. No hay aquí contrato genérico para crear una caja administrativa real: si se exige una desde el primer día, debe resolverse antes de incluirla en el alcance. No reutilizar como real la caja administrativa QA con 1.000 EUR. La decisión de apertura cero elimina la necesidad del contrato adicional **para importes no cero**, no autoriza altas de cajas por escrituras directas.

Importes QA que deben quedar conservados pero fuera de saldos, deudas, elegibilidad e informes reales: caja contable **1.405 EUR**, CxC **230 EUR**, gastos **160 EUR**, liquidaciones **545 EUR**, fuentes applied **30 EUR** y reserved **170 EUR**. No liberar reservas ni revertir cobros para lograr cero. Después del corte se debe comprobar central REAL = 0 y cero registros/aportaciones financieras reales iniciales. No afirmar que ya se verificó en producción un ámbito todavía inexistente.

Diciembre de 2026 pertenece al año calendario 2026; enero de 2027 al 2027. Frontera Madrid: **31/12/2026 23:00 UTC**. Las deudas conservan ID y aplicaciones al cobrarse en otro ejercicio; el cambio del filtro no reinicia caja ni saldos. Hay criterios distintos de programación, prestación/cierre, cobro, gasto y pago; no son informes fiscales oficiales.

El corte informativo del contrato es 01/12/2026 00:00 Madrid, pero **no hay activación automática por reloj**. La apertura exige una fecha ya efectiva (`p_effective_at <= now()`); no se puede preparar hoy una apertura con fecha futura del 1 de diciembre. Aprobar la fecha/hora efectiva de apertura/activación y su relación con la fecha formal, incluidas reservas reales anticipadas, antes de escribir.

## 5. Secuencia exacta propuesta y controles por fase

No es una transacción distribuida entre PostgreSQL, Auth, navegador y GitHub Pages. **No hay aprobación para ejecutar ninguno de los pasos siguientes.**

| Fase / orden | Acción futura acotada | Comprobación obligatoria antes de continuar |
|---|---|---|
| 0. Aprobar y ensayar | Aprobar manifiesto cifrado, cajas/fecha, ventana sin operaciones y alcance de las autorizaciones. Restaurar copia fresca en aislamiento; ensayar allí la secuencia con los datos reales del respaldo, apertura cero, tres retiradas 0051 y rollback. | Cuentas protegidas, 380 auditorías originales, importes QA, controles de permisos y resultado cero REAL. El ensayo sintético de 56 comprobaciones no sustituye este ensayo del inventario de producción. |
| 1. Copia final | Congelar operaciones; generar nuevo respaldo con snapshot, roles y Storage; comprobar deltas y restaurabilidad. El segundo ejemplar externo está pospuesto por el propietario. | Hashes, snapshot fresco, recuperación accesible y ninguna fila nueva sin aprobar. No cerrar sesiones protegidas para congelar actividad. |
| 2. Instalar inerte | Aplicar solo artefacto 0058 con versión aprobada, registro único e `ON_ERROR_STOP`, locks acotados y transacción única. Mantener frontend publicado actual. | Historial único; enabled=false; origen pending esperado; objetos/ACL/RLS correctos; 0057 apagada; cuentas y finanzas intactas. Auth y navegación administrativa siguen disponibles; aún no hay operación REAL. |
| 3. Retirar acceso QA | Ejecutar solo las tres revocaciones 0051 autorizadas, con claves/motivos fijados y actor propietario válido. Conservar cuentas Auth y actores. | Tres vínculos inactivos, roles conductor revocados, app_users QA inactivos y sesiones de aplicación afectadas terminadas. Solo dos app_users activos. No modificar roles protegidos. |
| 4. Clasificar | Comparar primero cada UUID/digest aprobado y revisar por contrato las **401 filas** de dominio: 399 QA y 2 REAL. No usar fechas ni nombres. | Ningún pending, dependencias coherentes y auditoría nueva exclusivamente esperada. No enviar ESTRUCTURAL/HISTÓRICO a la RPC. Leer antes de reintentar una respuesta incierta. |
| 5. Preparar apertura | Crear central REAL nueva, 0 EUR, con nombre/moneda/fecha/evidencia y clave aprobados; suspender la central QA identificada por snapshot. Revisar su digest actualizado como QA. | Recibo único, central REAL con apertura cero, ningún movimiento compensatorio; importes QA intactos. Aprobar como delta únicamente las filas/campos previstos. |
| 6. Activar | Invocar una sola vez la función privada por conexión de despliegue autorizada, en su propia transacción, con evidencia de recuperación/aceptación. | Sin pending ni drift; dos identidades/roles protegidos; cero cruces; apertura confirmada. Después: SELECT/RPC autenticadas solo REAL y cero contribuciones QA, incluida cobertura/reservas. No crear datos ficticios en producción para probarlo. |
| 7. Publicar frontend | Solo tras confirmar fase 6: empaquetar las fuentes locales 0058, probar, fijar nuevo hash de publicación y solicitar autorización de Git/publicación. El workflow sigue publicando exclusivamente `dist/pages`. | No reutilizar el hash del artefacto anterior; callback administrativo excluido y 0057 apagada. Recursos HTTPS, recarga de pestañas antiguas, caché y matriz de cliente anterior/nuevo comprobados. |
| 8. Abrir operación | Validación autenticada de Erick/Roner y módulos vacíos/caja cero; confirmar periodos y estado real. | Autorización final del propietario para altas reales. No confundir la instalación SQL con el inicio operativo. |

## 6. Estados intermedios y pruebas

Los tres recursos públicos `supabase.js`, `operational-data.js` y `reports.js` devolvieron HTTP 200 y coinciden con el artefacto anterior aprobado, **no** con las fuentes locales 0058. El cliente anterior no consulta el nuevo contrato. Mientras enabled=false, sigue existiendo lectura QA; no se debe presentar esa etapa como operación real. Publicar primero el cliente nuevo con 0058 inerte bloquea sus paneles operativos con un mensaje de preparación; por eso el orden propuesto publica después de activar y mantiene la ventana cerrada hasta validar todo. Autenticación/Usuarios/Configuración no deben bloquearse para simular mantenimiento.

Después de activar, la exclusión QA corresponde al backend incluso para pestañas antiguas; sus heurísticas antiguas pueden seguir omitiendo datos legítimos y carecen de los nuevos filtros anuales. No prometer compatibilidad visual completa antes de ensayarla. La recarga de pestañas, la publicación autorizada y la validación autenticada son puertas de salida de la ventana. Un fallo de publicación no autoriza desactivar el ámbito ni seguir operando con una combinación sin validar.

Las comprobaciones de lectura confirman compatibilidad estructural y de contratos. **No demuestran por sí solas una transición sin interrupción**, y el ámbito inerte no bloquea escrituras concurrentes. No instalar fuera de una ventana coordinada ni considerar los botones deshabilitados una barrera de servidor.

Pruebas que deben exigirse por fase:

- Artefacto: instalación individual/registro atómico en copia restaurada, fallo intermedio con rollback completo y rechazo seguro de reinstalación. Firmas, propietarios, ACL y search_path antes/después, 0057 sin habilitar.
- Clasificación: snapshot desactualizado, dato concurrente, REAL→QA, maestro compartido, pending, reintento incierto y auditoría incremental; cero modificación de las filas históricas originales salvo deltas expresamente aprobados.
- Retirada: tres casos 0051, idempotencia, JWT anterior sin acceso operativo, petición de acceso anterior no restaurada por 0057 y protección de ambos propietarios. Solo simulación/aislamiento para pruebas con efectos.
- Apertura: **cero**, repetición misma clave, payload distinto, central QA suspendida y revisada de nuevo; ninguna liberación de 30/170 EUR ni incorporación de los 1.405 EUR QA.
- Activación: pendiente/drift/usuario QA activo rechazan sin efectos parciales; concurrencia y transacción antigua; consultas y guardas financieras excluyen QA en servidor. Lecturas Superadministrador/Administrativo y rechazo de acceso conductor QA.
- Calendario/frontend: diciembre 2026/enero 2027 en Madrid, misma obligación cobrada en otro año, caja continua, sesiones/contextos tardíos, cliente anterior/nuevo y responsive 390/640/768/1024/1440. Suite global y paquete nuevos antes de publicar.

**Ejecutado ahora:** 4/4 pruebas locales de contexto/frontend/calendario y `git diff --check`. El primer arranque de esa prueba no tenía configurado el runtime DOM; se corrigió la variable temporal del proceso y la ejecución completa pasó sin cambios de código. Las 835 pruebas globales y 56 comprobaciones PostgreSQL son evidencia previa: no se repitieron ni se presentan como ejecutadas hoy. Este encargo se limitó a lecturas y documentación; no se aplicó 0058 ni siquiera sobre otra copia durante este preflight.

## 7. Respaldo actualizado y recuperación

La copia restaurada descrita en [0058-backup-validation.md](0058-backup-validation.md) sigue coincidiendo con las **116 tablas** y metadatos observados a las 12:24 UTC. Sigue siendo un corte, no una garantía para cualquier escritura futura. Repetir snapshot y comparación inmediatamente antes de la primera escritura; si hay deltas, aprobarlos y refrescar la clasificación.

La copia actual DPAPI depende del perfil Windows. **Propuesta de segundo ejemplar, no ejecutada:** en una máquina de confianza, descifrar la copia en memoria y volver a cifrar el contenido recuperable con una clave de recuperación independiente, por ejemplo con [age y destinatario público](https://github.com/FiloSottile/age). Guardar el archivo cifrado y sus hashes en soporte externo desconectado o almacenamiento privado independiente; custodiar la identidad privada por separado, con recuperación accesible al propietario fuera de este perfil/equipo. Copiar solo el `.dpapi` a un USB **no** elimina su dependencia del perfil original. No instalar herramientas, generar claves ni copiar respaldos sin concretar destino y custodia.

Antes de considerar suficiente ese segundo ejemplar: descifrarlo en otro equipo/perfil usando la clave independiente, verificar los hashes del dump original y repetir restauración PostgreSQL aislada con recuentos, permisos, identidades e importes. No enviar la clave junto al respaldo ni introducirla en argumentos, informes o Git. Hoy no existe todavía evidencia de esa segunda recuperación independiente.

Recuperación por fase:

1. Antes del COMMIT de una fase SQL: rollback de esa transacción; consultar estado tras cualquier desconexión. Clasificación, apertura, activación y publicación no revierten automáticamente juntas.
2. Tras instalar pero antes de activar: detener la secuencia si falla una comprobación; no publicar el cliente que bloquea por estado inerte, no borrar origen/objetos para simular reversión. Cualquier recuperación SQL exige autorización y ensayo del procedimiento elegido.
3. Tras activar: no existe contrato para volver enabled=false. Mantener parada la operación y obtener copia de los deltas; decidir recuperación consistente del respaldo con autorización específica. No restaurar solo caja, pagos o auditorías por separado.
4. Restaurar la copia anterior puede reactivar accesos QA y revertir sesiones/roles posteriores al corte: volver a verificar y aplicar, bajo autorización, la política de acceso antes de reabrir. Coordinar también el frontend correspondiente. Una reversión solo de frontend no deshace 0058 ni garantiza compatibilidad.
5. Después de actividad real: no sustituir la base por un corte antiguo perdiendo cobros o reservas. Capturar/proteger esa actividad y preparar recuperación conciliada; ningún rollback automático.

No se acredita recuperación completa de plataforma: claves JWT, configuración Auth/SMTP, secretos/despliegues Edge y GitHub Pages permanecen fuera del dump PostgreSQL. No se modificarán por instalar 0058, pero hay que conservar su configuración/credenciales por mecanismos independientes para una reconstrucción total.

## 8. Condiciones y autorizaciones pendientes

1. Aprobar el manifiesto propuesto, incluidos todos los maestros QA y la conservación de las identidades/historia; ninguna fila pendiente de origen requiere hoy una decisión individual adicional.
2. Aprobar fecha/hora y ventana sin operaciones, nombre de central y evidencia/responsable. La apertura de todas las cajas reales a 0,00 EUR ya está confirmada y no requiere otra decisión.
3. Utilizar el artefacto y las huellas vigentes del ensayo integral, incluida la corrección local explícita de agrupación de rendiciones. No reutilizar los hashes anteriores ni regenerar para aceptar una diferencia remota.
4. Obtener corte final vigente antes de escribir. El segundo ejemplar cifrado independiente queda POSPUESTO por decisión del propietario; no se presenta como realizado ni bloquea solicitar instalación.
5. Autorizar por separado instalación inerte, tres retiradas 0051, clasificación/apertura, activación privada y nueva publicación. La autorización de instalación sola no comprende las fases siguientes.

**Conclusión técnica:** no se encontró incompatibilidad remota ni divergencia de los contratos afectados. La instalación inerte es candidata a autorización una vez satisfechas las condiciones de ejecución/recuperación indicadas. **La activación y el inicio de actividad real continúan bloqueados hasta completar sus puertas de salida.** Ninguna acción remota de escritura se ejecutó en esta intervención.
