# Colaboradores externos: cálculo económico v3 (0084)

Implementación exclusivamente local. No se han consultado ni modificado sistemas de producción.
No se han creado acuerdos reales, activado reglas, cambiado impuestos de servicios ni publicado recursos.

## Contrato y alcance

- Migración aditiva: `20261213150823_0084_external_net_settlements.sql`. Numeración 0084 libre al crear el archivo con el CLI.
- Configuración privada `elara_private.external_settlement_agreements`, inicialmente vacía: referencia regla y, opcionalmente, excepción individual existentes; porcentaje, margen mínimo e impuestos quedan explícitos.
- Valores iniciales centralizados: colaborador 90 %, margen mínimo 10 %, IVA repercutido/soportado 10 %, soportado deducible en este modelo provisional. No constituye emisión de facturas ni contabilización fiscal.
- La configuración no puede reducir el mínimo del 10 %, tener periodos solapados ni retrotraer su fecha. Es inmutable y auditada; únicamente Superadmin válido puede registrar un acuerdo mediante un procedimiento servidor autorizado. No se concede acceso directo a la tabla ni se añade interfaz de configuración.
- Solo servicios creados después del registro del acuerdo y finalizados en su vigencia pueden usar v3. La activación futura requiere un acuerdo explícito en una transacción anterior a la creación del servicio. No hay backfill.
- Se reutilizan `settlement_rules`, `driver_settlement_overrides`, sus porcentajes efectivos, asignación ejecutante, cierre, precio definitivo y ámbito REAL/QA. Una discrepancia entre acuerdo y fuente efectiva bloquea la generación.
- Nuevas RPC administrativas explícitas: `preview_external_settlement_v3` y `generate_external_settlement_v3`. Misma autorización administrativa que la generación existente; Conductor no adquiere permisos administrativos.
- `generate_settlement` conserva v2 y no puede consumir por esa ruta servicios elegibles para un acuerdo v3. Un periodo semanal puede incluir servicios anteriores calculados con v2 junto a servicios nuevos v3: no se altera la periodicidad ni se recalculan los primeros con base neta.

## Importes y redondeos

Se utiliza `NUMERIC`, sin coma flotante. La base e IVA del cliente proceden del financiero definitivo almacenado; el IVA efectivo debe coincidir con el acuerdo. No se recalculan ni cambian impuestos del servicio para hacer encajar el modelo.

La base del colaborador es el menor entre el porcentaje redondeado y la base del cliente menos el mínimo de margen redondeado hacia arriba al céntimo. Su IVA se redondea una vez sobre esa base. Se rechazan entradas incoherentes, nulas, no finitas y resultados incompatibles con los límites brutos heredados.

Ejemplo comprobado: cliente 110 = base 100 + IVA 10; colaborador base 90 + IVA 9 = pago bruto 99; margen neto ELARA 10. El campo heredado `elara_amount` conserva 11 como importe bruto retenido: **no se redefine como margen neto**. `driver_amount` conserva el importe bruto pagadero y las reservas mantienen su significado anterior.

`economic_snapshot` por componente conserva acuerdo, base, porcentajes, impuestos, coste bruto, margen neto y ajuste de redondeo. La cabecera agrega exclusivamente los componentes v3 e indica su número; no presenta los servicios v2 de un periodo mixto como si fueran v3. Los snapshots v1/v2 son NULL.

## Preservación y seguridad

Los cuatro validadores/funciones compartidos imprescindibles se reemplazan conservando propietario y ACL: `prepare_settlement`, `validate_settlement_item`, `recalculate_settlement` y `check_settlement_economics`. El plan v2 original se conserva íntegro como `settlement_plan_v2_0084`; el nombre original añade únicamente el bloqueo de la ruta incorrecta para futuros acuerdos v3. Dependencias originales fijadas por MD5: deriva desconocida detiene la migración.

Las vistas scoped solo añaden las nuevas columnas, conservando `security_invoker` y el predicado de aislamiento. No cambian políticas, permisos existentes, usuarios, roles, Auth, Edge ni las reglas de conductores internos. La generación mantiene bloqueos, unicidad de derechos, reservas de efectivo, recálculo y auditoría del motor existente. Los acuerdos comparten el bloqueo de conductor con la generación para impedir carreras de activación.

No hay nuevas operaciones de caja, conciliación, comisiones históricas, cobro de clientes ni facturación documental. Las reservas siguen siendo reservas: no equivalen a aplicación definitiva de compensación ni a rendición.

## Validación reproducible

`node tests/external-net-0084.local.cjs` utiliza exclusivamente PostgreSQL 17.12 en loopback y una base aleatoria desechable. Reutiliza contratos hasta 0083, crea una liquidación v1 antes de instalar 0046 sin desactivar triggers y verifica preservación y recálculo tras 0084. Incluye v2, v3, periodo mixto, 110 EUR, 10.000 importes con céntimos, impuestos/porcentajes configurables, entradas inválidas, margen inferior al permitido, inmutabilidad, doble generación, ausencia de pagos/movimientos, autorización y REAL/QA.

Resultado: **12/12 escenarios en PostgreSQL 17.12**, incluidos 10.000 importes de prueba, ejecución concurrente mediante dos conexiones con rol efectivo `authenticated`, rollback tras fallo inyectado después de insertar la cabecera y rechazo de totales manipulados incluso con marcador de recálculo. Las ACL/propietarios/configuración de seguridad de todas las funciones existentes, las ACL de vistas y las políticas RLS se comparan íntegramente.

No se ejecutan suites globales ni pruebas visuales: no hay cambios de interfaz. Resultado definitivo e inventario SHA-256 en `temp/0084-local-result.json`. Comprobación de sintaxis Node y comprobación Git de espacios de los tres archivos sin errores; Git avisa de posible normalización LF/CRLF futura, sin alterar los bytes locales ni preparar archivos.

## Bloqueo de activación detectado

`src/js/settlements.js:1928` rechaza versiones distintas de 1/2 en `enrich`. Por tanto, generar una liquidación real v3 impediría cargar su listado en el frontend vigente. **No se ha cambiado esa interfaz**, expresamente fuera de alcance. El backend queda APTO LOCAL como motor inactivo; la activación funcional de acuerdos v3 está BLOQUEADA hasta autorizar y validar una adaptación mínima de lectura/presentación. No se debe generar v3 en producción con el frontend actual.

Instalar el esquema sin acuerdos ni liquidaciones v3 no altera los resultados v1/v2 comprobados; esto no equivale a autorización de instalación ni a una verificación de compatibilidad visual remota.

## Pendiente antes de una eventual instalación

Revisión y autorización independientes, hash exacto, comprobación de dependencias, respaldo restaurable y ensayo de instalación. Instalar sin acuerdos activos conserva las rutas actuales. La creación/gestión de acuerdos y su futura interfaz son una autorización separada; los acuerdos abiertos no se editan ni se cierran implícitamente. No se habilita configuración financiera ni de gestoría en esta fase.

Ante un fallo previo al COMMIT, ROLLBACK de la transacción completa. Después de uso real de v3 no se eliminan campos ni se convierte historia a v2: cualquier corrección requiere una migración hacia delante. Este paquete no ha sido instalado ni publicado.
