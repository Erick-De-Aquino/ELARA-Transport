# Ampliación del procedimiento común: alcances frontend, backend y mixto

Resultado local: **APTO**. La autorización del usuario permite continuar con
la publicación del rendimiento operativo tras esta validación.

El mismo comando `node scripts/publication.cjs` y el mismo motor común distinguen
los tres alcances. Frontend verifica pines, evidencia reutilizable, compatibilidad
con el backend publicado, conservación del backend en Git, paquete cerrado,
filtros del workflow, autorización exacta, árbol Git, push, workflow del commit y
cada recurso público. No instancia Runtime SQL; rechaza credenciales y campos
de migración, respaldo, Auth y probes SQL. No utiliza una migración ficticia.

Backend conserva el circuito SQL original: respaldo cifrado, restauración
aislada, ensayo, seguridad, economía, concurrencia, transacción, COMMIT y lectura
independiente; omite Pages. Mixto conserva el circuito completo anterior. Los
manifiestos históricos sin scope mantienen el comportamiento mixto.

Validación: **185 pruebas unitarias** (148 existentes, 26 de alcance y 11 de
filtros) y **10 escenarios PostgreSQL aislados** (los nueve anteriores y uno
solo backend), todos satisfactorios. Contenedores sin red, sin credenciales
productivas ni operaciones económicas reales. Evidencias en
`evidence/frontend-scope-unit.txt` y `evidence/frontend-scope-native.json`.
El primer arranque aislado fue impedido por permisos del sandbox sobre Docker;
no ejecutó SQL. El ensayo autorizado con acceso al motor local terminó bien.
Una aserción del nuevo test de CLI permitió mejorar el diagnóstico: ahora se
informa el identificador de la comprobación en vez de solo ERR_ASSERTION.

Los 22 archivos y 20 dependencias del expediente de rendimiento conservan sus
hashes. Se reutilizan 122 pruebas, ocho comparaciones Chromium, 34 mediciones SQL
y 32 casos nativos anteriores. Las tres fuentes funcionales permanecen intactas
respecto a la revisión aprobada. Las 93 migraciones históricas conservan los
hashes de `docs/publication/integrity.json`.

La compatibilidad 0109 procede de su publicación confirmada y las pruebas sobre
copia aislada. No se presenta como consulta productiva nueva. La migración 0109
está en el árbol Git publicado; otros SQL históricos locales, incluido 0105,
se conservan como dependencias de evidencia y no se incorporan a este commit.
Los cambios previos del fixture de seguimiento de cobros permanecen dentro del
hash de prueba aprobado: no son cambios funcionales adicionales.

El paquete continúa conteniendo exactamente 62 recursos, con hash
`7fa348a2c43fdc939abce462496412eb777b43f5f5ac50416f05ad3282af468c`.
Los 64 filtros del workflow siguen sincronizados: recursos y dos entradas del
build. No se modifica el workflow. Simuladores, fixtures, auxiliares, pruebas,
informes y credenciales quedan fuera de Pages.

Limitaciones conservadas: no se acredita una latencia productiva inferior a un
segundo; reproducir las mediciones SQL requiere la copia cifrada original y su
usuario DPAPI. Cambiar las dependencias de construcción o la configuración del
workflow requiere ampliar expresamente sus políticas y regresiones. No se
corrigen el aviso de metadatos Apple ni el favicon del simulador.

## Incidencia auxiliar anterior al commit

El primer intento productivo se detuvo al escribir el índice Git separado,
antes del commit/push y sin operaciones SQL. HEAD siguió en 1c09faaa y el índice
ordinario vacío. Había más de 40 GB libres. La causa inmediata demostrada fue
el fallo de escritura del índice temporal; no se identificó el actor del sistema
operativo, y no se atribuye el incidente a OneDrive ni a otro proceso sin prueba.

Dos preparaciones aisladas posteriores, una en el workspace y otra en la carpeta
temporal del sistema, completaron las 53 entradas y produjeron exactamente el
mismo árbol fd97aa105b71873a90f112c9326c5b76d2691a7a. No hicieron commit ni push.
Se conserva el intento fallido y la evidencia en
`evidence/frontend-index-incident.json`. No se modificó código para disimular el
fallo ni se relajaron controles: tras reconciliar HEAD, índice y pines se permite
un único intento nuevo del procedimiento común, con manifiesto actualizado y
otro directorio. Una repetición del fallo exige detenerse, sin ciclos ciegos.
