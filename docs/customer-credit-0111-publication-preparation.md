# Preparación controlada de 0111 — captura integral de permisos

Alcance `mixed`, proyecto `pfdvehcyauoncxeolcjc`, backend inicial esperado 0110
(`20261229121938`), destino `20261230192544`. La autorización del usuario permite
corregir auxiliares y publicar después de acreditar el ensayo integral aislado.
No permite modificar las fuentes funcionales aprobadas ni probar economía REAL.

## Diagnóstico medido y solución común

La referencia restaurada contiene 1.111 objetos (842 funciones, 170 tablas,
80 vistas, seis secuencias y trece esquemas), 32 roles y 35.552 pares objeto/rol.
Se mantienen 184.704 consultas nativas de privilegio y opción de concesión,
además de los permisos de columnas, propietarios, ACL, roles, RLS y DEFINER.
La captura anterior generaba 35.552 agregados correlacionados con ordenación
y construcción de objetos JSON, y repetía USAGE de esquema 35.552 veces.

| Medición sobre la misma copia aislada | Resultado |
| --- | --- |
| Captura original, consulta efectiva única, cliente | 9.172,86 ms |
| Plan original, EXPLAIN ANALYZE, servidor | 4.059,99 ms |
| Compactación intermedia, cliente / servidor | 5.753,13 / 1.576,51 ms |
| Resultado del ensayo integral intermedio | timeout 57014; candidato insuficiente |
| Captura definitiva, 32 lotes, suma de tiempos cliente | 7.421,08 ms |
| Lote definitivo mínimo / máximo, cliente | 106,48 / 391,54 ms |
| Primer lote definitivo, EXPLAIN ANALYZE, servidor | 252,06 ms |

Son mediciones reales, no un compromiso de latencia futura. El tiempo cliente
incluye transporte/JSON/adaptador y se distingue del tiempo de servidor.
Las muestras de actividad del benchmark no presentan PID bloqueante. Los
planes no muestran lecturas de disco ni spill temporal en la consulta original
medida; el trabajo dominante está en evaluar/representar la matriz completa.
No se identifica un bloqueo ajeno como causa del timeout reproducido.

`scripts/publication/effective-privileges.cjs` conserva las funciones nativas
`has_*_privilege` y WITH GRANT OPTION. Devuelve vectores booleanos compactos y
reconstruye exactamente el contrato anterior en memoria. Cada sentencia visita
un rol y hasta 2.048 objetos, ordenados por classid/OID; recorre todos los roles
y páginas. No se limita el total de comprobaciones. Se verifican cardinalidad,
pertenencia, unicidad y forma completa; un error o lote incompleto bloquea sin
reintento. Los permisos USAGE por esquema/rol se calculan 416 veces.

La captura exige READ ONLY con REPEATABLE READ o SERIALIZABLE. El respaldo ya
trabajaba en REPEATABLE READ; su copia aislada usa ahora ese aislamiento para
la cápsula. Se conservan los límites 8.000/3.000/30.000 ms. No se desactiva JIT,
no se introducen excepciones por objeto, versión, tabla, rol o proveedor y no
se escriben catálogos internos ni se ajustan permisos productivos.

El hash canónico completo anterior y posterior es idéntico:
`0d214e0d7dbb96a218af85aa575ba9fb4b3c9f8915fdc7d28de285f35dd7f588`.
Las mediciones, SQL y planes quedan en
`docs/customer-credit-0111-evidence/security-capture-performance/`.

## Validación y preservación

Siete regresiones específicas verifican todas las clases de objeto, privilegios,
grant option, cobertura de múltiples páginas/roles y rechazo de vectores nulos,
incompletos, duplicados, roles u objetos desconocidos y errores sin reintento.
La regresión nativa de restauración compara todas las filas contra el SQL
anterior y conserva el rechazo de pérdidas/ampliaciones de permisos, propietarios,
roles, membresías, RLS, DEFINER, ACL predeterminadas y de columnas.

Se reutilizan las evidencias funcionales, económicas, visuales y de concurrencia
de 0111 únicamente con hashes verificados. No se modifica SQL 0111, interfaz ni
simulador. La aprobación manual está cerrada. La prueba de valores obsoletos,
reconfirmación y ausencia de duplicidades sigue acreditada en los resultados
aprobados. El paquete conserva 63 recursos y hash
`d18ca2fdedc271c0c7d480a3c7997a867415e622a7b5bdeb16a6742db0432956`.

Los intentos anteriores se conservan. El único intento productivo anterior no
llegó a DDL (`ddl_attempts:0`, `committed:false`, rollback confirmado). Cada nueva
ejecución debe reconciliar la versión efectiva y obtener respaldo, restauración,
Auth, preflight y controles temporales frescos por el procedimiento común.

El informe definitivo de la ejecución será
`docs/customer-credit-0111-publication-report.md`; esta preparación no afirma
que ya exista COMMIT productivo ni despliegue público de 0111.

La primera validación de la captura acotada superó 270 pruebas unitarias, dos
pruebas de catálogo, cuatro de restauración y once escenarios PostgreSQL. Su
ensayo representativo superó la captura/respaldo, pero falló en Docker al
restaurar, antes de DDL. Un `restore-check` aislado posterior verificó exactamente
los 1.111 objetos, 35.552 pares y 170 tablas, con catálogo base idéntico. No se
afirma una causa no demostrada para el fallo Docker anterior. Se conserva el
intento. La instrumentación temporal de diagnóstico se archivó fuera del
paquete y se retiró después del diagnóstico, preservando el hash previamente
acreditado de Docker. El toolchain definitivo vuelve a ser exactamente
`0ce040daba9aaa32a4061057cf47ab85bfc003fb42be0fca5604e044a635730e`,
que superó las 270 regresiones y los once escenarios. La equivalencia de los
hashes permite conservar esa evidencia. Sigue siendo obligatorio superar el
ensayo integral antes de ejecutar la publicación productiva.
# Revisión integral de rendimiento del publicador — 31/12/2026

El ensayo `run-1798728529879` completa todos los gates con **APTO LOCAL**,
COMMIT exclusivamente aislado, restauración equivalente y 63 recursos en
loopback. Toolchain: `c4b2e0ede724f00e812f04b250aa34823422bb6946cd1a2ff0a18a36066c04aa`.
Las evidencias están en `customer-credit-0111-evidence/publication-performance/`.
No se ejecutaron nuevamente las pruebas funcionales ni visuales cerradas.

La medición histórica de 43.585 ms es edad nativa de la transacción en una
muestra, sin bloqueadores en esa muestra. Carece de trazas por consulta:
no es posible reconstruir retrospectivamente tiempos puros de servidor,
red, CPU o adquisición/liberación de bloqueos. Sus gates cliente eran
8.908 ms de preflight, 1.386 ms de aplicación y 36.404 ms de precommit hasta
el fallo. No se suman como si fueran el mismo reloj ni se atribuye toda la
mejora posterior a una sola causa. La comparación nueva conserva los gates
y añade telemetría por consulta/hash y spans; no inventa un desglose histórico.

Se acreditan tres fuentes de trabajo auxiliar: normalización repetida de
catálogos ya normalizados, preparación/limpieza redundante de contextos y doble
lectura de la misma muestra RLS, y cifrado síncrono que bloqueaba el heartbeat.
Este último produjo una pausa observada de 56.681 ms y un FATAL nativo de
inactividad; el cifrado/verificación ahora usa un worker con la implementación
DPAPI existente. No se cambia el cifrado, su roundtrip ni el límite de 30 s.

La comparación de catálogos de 3.675.443 bytes pasó, en tres parejas, de
1.565/1.403/1.182 ms a 437/272/244 ms, conservando el contrato canónico y
congelando sólo capturas normalizadas. La equivalencia de lecturas se probó
para los tres perfiles y las denegaciones. Sus tiempos dependen de la carga:
una pareja midió 6.247/4.475 ms y la final 1.646/1.670 ms. La reducción de
intercambios no se presenta como aceleración garantizada de cada ejecución.
Los fixtures de sesión son locales, no económicos y su ROLLBACK se verifica.

| Etapa del ensayo integral nuevo | ms cliente |
| --- | ---: |
| Artefactos y paquete | 754 |
| Versión/referencia | 6.473 |
| Respaldo cifrado y referencia | 45.195 |
| Restauración y ensayo | 93.831 |
| Preflight fresco de lectura | 9.545 |
| Preflight instalador | 5.461 |
| Aplicación DDL y auxiliares inmediatos | 604 |
| Integridad/seguridad/concurrencia precommit | 5.840 |
| COMMIT, hashes y guardia temporal final | 442 |
| Lectura posterior independiente | 9.528 |
| Verificación pública simulada, 63 recursos | 605 |

Duración total cliente: 186.743 ms; los gates suman 178.279 ms y los 8.464 ms
restantes incluyen cifrado del catálogo esperado y coordinación fuera de gates.
No se dispone de una separación más fina de ese resto. Transacción instaladora
cliente: 12.388 ms.
Edad nativa inmediatamente antes del COMMIT: 12.362,721 ms. Desde la marca
previa al DDL hasta esa comprobación: 6.437 ms, sólo cota superior de retención
de bloqueos DDL, no duración exacta de bloqueo/espera. La transacción READ ONLY
de respaldo duró 51.669 ms y conserva su heartbeat; no se confunde con el
instalador ni con un bloqueo AccessExclusive. No se detectaron bloqueadores ni
esperas incompatibles en las comprobaciones nativas; no se afirma observación
continua entre muestras.

Dentro del instalador, los spans de catálogo suman 6.200 ms, de integridad de
datos 1.736 ms, Auth/grafo de seguridad 697 ms, economía 318 ms y probes/RLS
737 ms. Incluyen cliente y procesamiento auxiliar. Las consultas de esas etapas
acumulan unos 6.480 ms cliente; el resto corresponde a comparaciones, checks,
hashes, escrituras del expediente y coordinación. Los spans anidados no se suman.
El tiempo servidor y el de transporte/decodificación no pueden separarse
exactamente a partir de esta telemetría cliente.

Se mantienen statement=8.000 ms, lock=3.000 ms y transaction=30.000 ms. La
guardia final nativa vuelve a exigir el presupuesto tras verificar hashes y
toolchain. Continúan fuera del instalador respaldo, restauración, preparación
Git y cifrado. Permanecen dentro catálogo, datos, economía, Auth, permisos/RLS,
probes, ledger y concurrencia. No se cachean snapshots dinámicos entre fases.
Otros límites revisados: conexión TLS 15 s, adaptador aislado 30 s, operaciones
Docker 240 s, HTTP por recurso 20 s con cuatro trabajadores, Git hasta 60 s,
Auth/autorización 1 h y antigüedad de respaldo hasta 6 h; ninguno se amplía.
DPAPI mantiene su implementación existente y se observa fuera del hilo del
coordinador; no se presenta el timeout de Docker como límite de DPAPI.

Una restauración aislada intermedia devolvió DOCKER_COMMAND_FAILED sin detalle
suficiente para acreditar retrospectivamente su causa. La comprobación de
restauración independiente posterior pasó con el mismo respaldo, y el ensayo
integral fresco también pasó. Se conserva el fallo; no se inventa una causa ni
se relaja el gate de restauración. Dos errores de preparación del fixture de
sesiones (inventario de comparación y metadatos de refresh incompletos) se
corrigieron sólo en el test; Auth rechazó el fixture incompleto como corresponde.

Regresiones actuales: 275 unitarias, dos pruebas nativas de catálogo, cuatro
pruebas de restauración con once comprobaciones nativas y once escenarios
integrales PostgreSQL. Todos los manifiestos nativos y el ensayo representativo
coinciden con el toolchain indicado. La publicación productiva sigue exigiendo
sus propias comprobaciones temporales frescas; este apartado no acredita un
COMMIT remoto ni un workflow productivo.

