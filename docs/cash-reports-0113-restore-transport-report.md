# 0113 — corrección general del transporte de restauración

Los intentos `cash-reports-0113-corrected-attempt-1` y `attempt-2` se detuvieron
en la restauración aislada, antes de cualquier DDL productivo. Ambos conservan
acuse de ROLLBACK, `ddl_attempts:0`, `committed:false` y estado transaccional
cierto. La versión inicial efectiva leída fue 0112, `20270101152936`.

El diagnóstico aislado descartó que la referencia adicional fuera la causa:
el mismo respaldo restauró con y sin ella. La instrumentación común acreditó
`spawnSync.error.code:EOF`, salida del hijo cero y ausencia de error SQL durante
`pg_restore --list`. Con un archivo de 4.231.205 bytes, tres lecturas produjeron
el mismo índice de 357.050 bytes y SHA-256
`665ce9e38671008837622afb0d015b718b445d2f7a14f496ee874eb2175642e5`;
dos notificaron EOF. El lector del índice puede terminar sin consumir todo el
stdin: es una carrera de transporte, no una prueba de seguridad fallida.

La solución permanente en `scripts/publication/docker.cjs` y `runtime.cjs`
es copiar el archivo completo al tmpfs del contenedor propio `network:none`,
verificar su SHA-256 y ejecutar índice/restauración desde archivo. No se ignora
EOF, no se cambian límites, comparadores, permisos ni contratos funcionales.
El diagnóstico de errores se entrega al cifrado ya existente del motor común.
No se introdujo otro publicador ni un camino productivo alternativo.

Tres regresiones unitarias cubren diagnóstico privado, preservación de errores
y límites, archivo exacto, rechazo de hash distinto y contenedor inválido.
La comprobación nativa acredita tres garantías: hash de archivo, identidad
byte a byte del índice y eliminación de la carrera sin ignorarla.
El ensayo integral con referencia de producción restaurada pasó en 218.974 ms:
1.121 objetos, 35.872 filas de permisos efectivos, ninguna diferencia efectiva
de seguridad, rollback exacto, instalación y COMMIT aislados, conservación
económica y probes de lectura del manifiesto. La procedencia histórica de ACL
gestionadas permanece registrada y no se confunde con igualdad física de
`pg_init_privs`.

Evidencias originales preservadas en `temp/cash-reports-0113-archive-fixed-full`,
`temp/cash-reports-0113-archive-transport-verified.json` y los dos directorios de
intento. Se incorporan copias pinadas al expediente de corrección. La validación
oficial completa se ejecutó con el código auxiliar congelado. Un ensayo previo
invalidado por una edición durante su ejecución se conserva como tal; el gate
`TOOLCHAIN_CHANGED` actuó correctamente. No acredita un defecto funcional.

Los hashes del SQL corregido, Caja, CSS y Reportes permanecen iguales a los
ya validados. El paquete público sigue conteniendo 63 recursos, hash
`940d997c3abcbf782c1d85308547748277da9844e060c8e5e78d81e937d64894`.
Ninguna de estas pruebas conectó o escribió en producción. La reanudación
requiere una ejecución común nueva con respaldo fresco y todos los gates vivos.
