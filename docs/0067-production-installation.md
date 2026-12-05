# 0067 — Confirmación de precio del conductor

La migración `20261205105932_0067_driver_service_pricing.sql` se instaló el 5 de diciembre de 2026 mediante una transacción verificada. COMMIT confirmado.

SHA-256 autorizado: `3f4b5d2c265d61dabde3165c0a5fee9f82e02ad273c62e9aabf2c4845700ead0`.

El frontend muestra el precio previsto con IVA incluido desde la asignación y lo mantiene visible cuando existe precio definitivo o bloqueo fiscal. La ausencia acreditada de importe se diferencia de una lectura no disponible. El conductor confirma el previsto sin reintroducirlo o indica un total distinto con motivo. La evidencia de prestación y el porcentaje histórico siguen siendo obligatorios para el registro definitivo. El efectivo conserva su operación independiente 0050.

## Verificaciones

- Preflight financiero del libro completo, según `docs/0067-financial-preflight.md`, satisfactorio.
- Respaldo fresco cifrado, restaurado sin red ni puertos; contraste de 124 tablas, 1.059 restricciones, 350 funciones y 248 índices.
- Ensayo del SQL sobre la restauración y ensayo transaccional del controlador con rollback aprobados.
- Suite global: 1.063 pruebas aprobadas. Verificador final: 15 pruebas específicas aprobadas. PostgreSQL nativo 17.12 aislado: 21 casos aprobados, incluidas concurrencia, rollback y rendiciones mediante contratos reales.
- Chromium local: flujo nuevo en 320, 390, 768 y 1440 px, precio previsto independiente, teclado y scroll. Regresiones del historial y formulario de efectivo satisfactorias.
- Dentro de la instalación se conservaron las filas de las 84 tablas anteriores del dominio, los 350 contratos y sus propietarios/permisos. Integridad financiera y hash del snapshot idénticos antes/después.
- Las cuatro funciones nuevas y sus tablas privadas coinciden con la referencia ensayada; los originales recuperados proceden exclusivamente de recibos acreditados. No se modificaron precios, pagos, rendiciones, movimientos o liquidaciones existentes.
- 0050, 0063 y 0066 permanecen intactas. Sin cambios de roles, Auth o RLS anteriores. Diez archivos ajenos conservados.

Los controles detuvieron intentos anteriores en fase de solo lectura por la actualización periódica de sesiones. Se identificaron los campos cambiados y se renovó el respaldo tras una renovación de caducidad; los intentos detenidos no ejecutaron DDL ni enviaron COMMIT. Solo se admite el avance monotónico de los dos campos de heartbeat documentados; la caducidad y los demás campos de seguridad mantienen comparación estricta.

## Publicación y límites de la comprobación

Este cambio publica únicamente frontend, migración, verificador, pruebas y documentación del encargo. El empaquetador conserva la lista de 58 recursos públicos y comprueba su integridad. El workflow de Pages asociado al commit debe terminar en success y los recursos desplegados deben coincidir por SHA-256 con el paquete de ese commit.

Las pruebas visuales locales utilizan fixtures y no equivalen a registrar operaciones reales. La comprobación autenticada de producción debe limitarse a lecturas del portal. Los respaldos y snapshots con identificadores/importes operativos permanecen cifrados fuera del repositorio y del paquete público. El resultado final del workflow y las comprobaciones públicas se registran en el informe de entrega, sin incorporar evidencia financiera privada al commit.
