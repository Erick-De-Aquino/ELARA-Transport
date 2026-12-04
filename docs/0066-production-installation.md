# 0066 — Instalación confirmada en producción

El 4 de diciembre de 2026 se instaló exclusivamente la versión corregida de 0066 en `pfdvehcyauoncxeolcjc`, con **COMMIT confirmado** y verificación posterior de solo lectura satisfactoria. Este registro supera el estado de bloqueo del intento anterior documentado en `0066-installation-blocked.md`; las evidencias del ROLLBACK anterior se conservaron.

## Identidad y fuente

- PostgreSQL de producción 17.6; conexión TLS `verify-full` con CA y hostname verificados.
- Versión registrada: `20261204154059`, nombre `0066_service_total_pricing`.
- SQL aprobado e instalado: `supabase/migrations/20261204154059_0066_service_total_pricing.sql`.
- SHA-256: `6bb30b5a64aa39d1d07e72f9773100e16e321fbf1216e786af4435f974edfc0f`.
- El historial conserva el SQL aprobado completo. No se modificó para resolver errores ni se instalaron otras migraciones.

## Preflight y respaldo

Se confirmaron 0065 instalada y 0066 ausente, igualdad del SQL generado con las dependencias actuales, historial previo, funciones, permisos, RLS, índices, contratos 0050 y aislamiento QA/REAL. El ACL de `prepare_service_financial()` se verificó con la referencia específica reconciliada.

El respaldo anterior dejó de representar exactamente `app_sessions`. Se conservó y se generó otro mediante snapshot exportado de solo lectura, `pg_dump` 17 y TLS verify-full. El nuevo archivo original tiene 2.693.609 bytes; el archivo cifrado final, 2.693.830 bytes. Se comprobaron código real de salida 0, SHA-256, descifrado y restauración en PostgreSQL aislado sin red ni puertos.

La restauración verificó hashes de 121 tablas, 1.040 restricciones, 340 funciones con propietarios/ACL, 244 índices, RLS, permisos, triggers y vistas. El preflight final confirmó que los hashes de las 121 tablas del respaldo nuevo coincidían con producción. Los respaldos y evidencias completas permanecen cifrados fuera de Git, en el almacén privado local del propietario. El cifrado DPAPI CurrentUser depende del perfil Windows y sus claves de recuperación; el archivo por sí solo no garantiza portabilidad a otro perfil.

## Transacción y conservación

El controlador reconciliado se ensayó previamente en PostgreSQL local, con ROLLBACK confirmado. En producción, tras bloquear las tablas y repetir el preflight, se aplicó exclusivamente el SQL aprobado, se registró la versión y se verificó el estado antes de enviar COMMIT. La respuesta fue COMMIT confirmado.

Se contrastaron 12 contratos nuevos/reemplazados, 338 funciones ajenas y 81 tablas existentes. Se preservaron los índices, permisos, RLS, roles, Auth, auditoría y datos históricos comparados. El ACL antes/después de `public.prepare_service_financial()` permaneció exactamente:

```text
{postgres=X/postgres,service_role=X/postgres}
```

No hay EXECUTE para PUBLIC, anon ni authenticated en esa función; service_role no obtuvo delegación. No se ejecutaron GRANT/REVOKE correctivos fuera de las instrucciones del SQL aprobado para sus contratos nuevos. El usuario propietario y los contratos existentes conservaron sus permisos.

## Resultado fiscal y financiero

- Una política inicial de IVA del 10 %, con vigencia desde la instalación, sin aplicación retrospectiva automática.
- Historial y contratos auditados de configuración/revisión disponibles. Las tablas privadas conservan RLS y no permiten acceso directo de roles API.
- Selección de IVA por devengo acreditado, revisión exclusiva del Superadministrador, evidencia y controles de concurrencia; falta de revisión o cobertura impide finalizar. Anticipos y casos especiales no se resuelven inventando fechas o porcentajes.
- Persistencia inclusiva con cálculo exacto de base y cuota; total acordado y borradores separados de cobros y liquidaciones.
- Los cálculos, redondeo, idempotencia, concurrencia, rollback y cierres 0050 se comprobaron en los ensayos aislados, sin transiciones de prueba en producción.
- Ningún precio existente finalizado o recalculado por la instalación; cero revisiones fiscales o recibos de operaciones de precio creados sobre datos reales durante la intervención.
- SRV-000017 sigue cancelado. SRV-000018 y SRV-000019 siguen completados operativamente, con precio draft, cero pagos y sin fecha/revisión fiscal asignada por el instalador.
- Tres cajas REAL con saldo 0,00 EUR. VEH-0011 conserva sus dos vínculos administrativos. Pagos, cuentas por cobrar, liquidaciones e históricos QA/REAL permanecen sin variaciones atribuibles a la instalación.

## Publicación y límites de validación

El backend quedó verificado antes de preparar la publicación coordinada. El paquete estático contiene 58 recursos; su SHA-256 agregado es `69dd81b292fd1c0fa4c0f102d888a9fec96779fb1a8ddfe15d4c5200094304eb`. Las reglas específicas de `.gitattributes` preservan los bytes del SQL instalado y del nuevo recurso de precio, evitando normalización que cambiaría los hashes aprobados.

Los ensayos locales incluyen 26 pruebas específicas, 20 escenarios nativos PostgreSQL 17.12 y responsive en 390, 640, 768, 1024 y 1440 px, con scroll, foco, teclado y Escape. La suite global se ejecuta nuevamente como condición del commit de publicación. La verificación del workflow y de todos los hashes públicos se entrega con el commit y el resultado final de la intervención; no se atribuye éxito de despliegue únicamente por haber instalado el backend.

No se introducen importes ni fechas fiscales reales para pruebas técnicas. La revisión autenticada de documentos, devengo y clasificación fiscal de servicios reales corresponde a su operación posterior autorizada; no se completó implícitamente al instalar. No se finalizaron SRV-000018 ni SRV-000019.

Antes de COMMIT, la recuperación prevista era ROLLBACK. Tras este COMMIT, no se elimina automáticamente el nuevo esquema ni se restaura un respaldo sobre producción: ante una incidencia se conservan snapshots, recibos e historial y se prepara una corrección hacia adelante, con la reconciliación de cualquier operación posterior.
