# 0066 — Reconciliación acotada del ACL de prepare_service_financial

**Dictamen: SEGURO CONTINUAR respecto a esta discrepancia de ACL.** Inspección y validación del 4 de diciembre de 2026. **0066 sigue sin instalar.** Esta intervención no ejecutó GRANT/REVOKE, migraciones ni intentos de instalación en producción, y no hizo commit, push o deploy.

## Origen: histórico confirmado; mecanismo inicial probable

El permiso adicional es anterior al intento de 0066. Las evidencias cifradas previas a 0058 —tanto origen como restauración—, 0063, 0064, 0065 y la evidencia anterior al intento fallido de 0066 contienen exactamente:

```text
{postgres=X/postgres,service_role=X/postgres}
```

La lectura actual de producción confirma la misma ACL y el propietario `postgres`. El catálogo actual identifica una concesión directa cuyo grantor es `postgres`; no procede de una membresía heredada de `service_role`.

El mecanismo inicial más probable son los privilegios por defecto del esquema `public` al crear la función. Actualmente `pg_default_acl` contiene para funciones creadas por `postgres` en `public` EXECUTE para `postgres`, `anon`, `authenticated` y `service_role`. La migración 0007 creó la función y revocó explícitamente PUBLIC, `anon` y `authenticated`, sin revocar `service_role` ni incluir un GRANT explícito a este último para esta función. El historial remoto que menciona la función corresponde a 0007 y 0058; 0058 la reemplaza con `CREATE OR REPLACE`.

Un ensayo en PostgreSQL 17.12 reprodujo esos privilegios por defecto, ejecutó la definición histórica de 0007 y sus tres revocaciones, y obtuvo exactamente la ACL de producción. Después confirmó ROLLBACK y eliminó su base local. Esto demuestra el mecanismo, no la fecha o comando exactos del primer GRANT: `pg_proc` y `pg_default_acl` no proporcionan aquí un registro cronológico de esa concesión. La antigüedad y continuidad sí están confirmadas por las evidencias anteriores a 0066; no se atribuye el permiso a 0066.

## Firma, propietario y privilegios observados

- Firma exacta: `public.prepare_service_financial()`; sin argumentos, resultado `trigger`.
- Propietario: `postgres`; `SECURITY DEFINER`; `search_path=public`.
- Identidad de producción observada: OID `18935`; MD5 del cuerpo previo a 0066 `41a941f92c4119da4364283b65c86cf1`.
- ACL explícita: solo EXECUTE de `postgres` y `service_role`, ambos concedidos por `postgres`, sin `WITH GRANT OPTION` almacenado en esas entradas.

| Sujeto | EXECUTE explícito | EXECUTE efectivo | Delegación efectiva | CREATE en public |
|---|---|---|---|---|
| postgres | Sí | Sí | Sí, por propiedad | Sí |
| service_role | Sí | Sí | No | No |
| PUBLIC | No | Ninguna concesión colectiva | No | No se usa como referencia de propietario |
| anon | No | No | No | No |
| authenticated | No | No | No | No |

`postgres` y `service_role` tienen BYPASSRLS en este proyecto; no son superusuarios según la lectura de `pg_roles`. La membresía de `postgres` en otros roles no altera el hecho de que ambos sujetos tienen entradas directas en la ACL de esta función. No se encontró una membresía de `service_role` que explicase una concesión heredada. PUBLIC es el destinatario colectivo de ACL, no una fila de `pg_roles`; no se inventa una consulta de privilegio para un rol llamado PUBLIC.

## Dependencias y alcance de seguridad

`pg_depend` identifica el lenguaje PL/pgSQL, el esquema public y el trigger `prepare_service_financials` sobre `public.service_financials`. El trigger está habilitado y actúa antes de INSERT y de UPDATE de las columnas editables fiscales y de precio. El cuerpo consulta los datos operativos y pagos a través de referencias de esquema explícitas. Las dependencias internas de PL/pgSQL no forman necesariamente un grafo completo en `pg_depend`; se revisaron también cuerpo, migraciones y menciones en definiciones.

No se encontró una RPC que invoque directamente esta función por su nombre. Es una función de trigger: en PostgreSQL nativo, una llamada directa mediante SELECT con el rol `service_role` y EXECUTE concedido devuelve `0A000`, porque necesita contexto de trigger. Los flujos de precio la alcanzan por sus operaciones sobre `service_financials`. La documentación de PostgreSQL exige EXECUTE al usuario que crea o reemplaza el trigger; ese usuario es `postgres`, que ya conserva su permiso.

Otro ensayo aislado retiró temporalmente solo el EXECUTE de `service_role`, mantuvo `authenticated` como rol SQL y ejecutó las RPC de creación, revisión y finalización de precio con las identidades sintéticas autorizadas. El flujo pasó y el trigger funcionó; la transacción revirtió después datos y revocación. No se identifica, por tanto, una dependencia directa de ese permiso adicional en ese flujo. Esto no justifica retirarlo de producción: conservar un permiso histórico de backend es la opción compatible y dentro del alcance autorizado; su eliminación sería un cambio de seguridad distinto que podría afectar consumidores externos o tareas administrativas no representadas en el ensayo.

Conservarlo no concede ejecución a frontend anónimo o autenticado, no concede delegación a `service_role` y no convierte el trigger en una RPC de negocio. `service_role` sigue siendo un rol de backend privilegiado cuya credencial debe permanecer fuera del cliente. El uso de SECURITY DEFINER y `search_path=public` es preexistente: se comprobaron su propietario y la ausencia de CREATE en public para los tres roles API. Se preserva, no se presenta como una autorización para ampliar privilegios ni como una auditoría global de seguridad.

## Efecto del SQL 0066

0066 usa `CREATE OR REPLACE FUNCTION` sobre la misma firma. PostgreSQL conserva propietario y permisos al reemplazar una función de este modo. El ensayo local con la ACL histórica confirmó también conservación del OID, tipo de retorno, modo de seguridad, search_path, ACL explícita y permisos efectivos antes/después.

La diferencia exacta de la referencia anterior era solo:

```text
fixture anterior: {postgres=X/postgres}
producción:       {postgres=X/postgres,service_role=X/postgres}
```

No se modificó el SQL para agregar, revocar o normalizar permisos en producción.

## Reconciliación local realizada

1. Se añadió `scripts/qa/service-pricing-0066-acl.cjs`, un verificador **solo de lectura** exclusivo de esta firma. Fija exactamente grantor, destinatarios y ausencia de opciones de delegación mediante la ACL permitida; comprueba propietario, retorno, argumentos, SECURITY DEFINER, search_path, permisos efectivos y CREATE en public de los roles esperados. No adopta automáticamente lo que encuentre en vivo ni ignora ACL nulas o diferencias arbitrarias.
2. La fixture de 0066 concede EXECUTE a `service_role` **solo en la base desechable local**, antes de capturar su referencia. No se alteran privilegios por defecto globales ni se parchean fixtures ajenas.
3. La referencia temporal `temp/0066-expected-contracts.json` se regeneró. Comparada con la anterior, solo cambiaron dos campos: el ACL de `prepare_service_financial` en su entrada `before` y en su entrada `after`. Las demás funciones y propiedades quedaron idénticas.
4. El preflight temporal exige ahora esa referencia exacta; el controlador captura el estado específico de la función en la línea de base y exige su igualdad antes/después. La verificación posterior rechaza una línea de base ACL ausente. Permanecen las comparaciones completas y estrictas de todas las demás funciones, tablas, índices, RLS, permisos e historial. No se flexibilizó globalmente el verificador.
5. Se conservó la evidencia del intento fallido y su ROLLBACK. No se retiró la barrera que impide reintentar un intento previo ni se ejecutó el modo remoto de instalación. El ensayo nuevo tiene evidencia independiente de la anterior.

## Pruebas y comprobaciones

- **26 pruebas específicas PASS / 0 FAIL**: 14 escenarios SQL de 0066 y 12 de interfaz.
- **20 escenarios PostgreSQL 17.12 nativo PASS / 0 FAIL**: 14 semánticos, cinco carreras reales entre conexiones independientes y un escenario de aislamiento que comprueba dos modos prohibidos.
- Las pruebas negativas específicas rechazaron nueve alteraciones locales: EXECUTE para PUBLIC, para anon, para authenticated; delegación a service_role; retirada del permiso histórico de service_role; cambio a SECURITY INVOKER; cambio de search_path; cambio de propietario; y obtención de EXECUTE por anon mediante membresía heredada de service_role. Cada alteración se revirtió mediante savepoint y se volvió a verificar la referencia exacta.
- Ensayo del controlador reconciliado: satisfactorio en PostgreSQL local, con 12 contratos nuevos/reemplazados, 338 funciones ajenas preservadas, 81 tablas conservadas y ROLLBACK confirmado.
- Reproducción del origen probable mediante defaults y revocaciones 0007: satisfactoria en PostgreSQL nativo y revertida.
- El primer intento del test nuevo de dependencia exigía la cadena `20.00` aunque había enviado el numeric `20`. Se corrigió únicamente esa expectativa textual a `20`; no cambió el cálculo ni el SQL.
- `git diff --check` y comprobación sintáctica de los archivos JavaScript relacionados: satisfactorios.
- SHA-256 de 0066 intacto: **`6bb30b5a64aa39d1d07e72f9773100e16e321fbf1216e786af4435f974edfc0f`**.
- Diez archivos ajenos conservados mediante comparación SHA-256 antes/después. Respaldos y evidencias previas conservados; ningún commit, push o deploy.

La lectura final con TLS verify-full confirmó misma ACL, propietario, seguridad, OID y cuerpo de la función que al empezar esta intervención, y 0066 todavía ausente. Las conexiones a producción fueron exclusivamente de lectura; GRANT, REVOKE, cambios de roles y aplicación de SQL solo ocurrieron dentro de las bases de ensayo locales y se revirtieron/eliminaron.

## Riesgos residuales y siguiente límite

El origen inicial exacto del GRANT no tiene fecha/actor administrativo histórico demostrables con el catálogo disponible; se informa como probable mecanismo por defecto, no como una concesión manual confirmada. El rol service_role mantiene las capacidades privilegiadas preexistentes y puede haber consumidores externos no inventariados. No se revoca ni se amplía esa superficie en este trabajo.

La discrepancia que bloqueó el verificador queda resuelta sin alterar SQL ni producción. Una futura instalación requiere el preflight y respaldo actualizados y el procedimiento autorizado; **no se realizó ni se reintentó aquí**. Las pruebas locales no sustituyen esa fase.

Fuentes primarias: [PostgreSQL 17: CREATE FUNCTION y conservación de permisos](https://www.postgresql.org/docs/17/sql-createfunction.html), [CREATE TRIGGER y permisos de creación](https://www.postgresql.org/docs/17/sql-createtrigger.html), [ALTER DEFAULT PRIVILEGES](https://www.postgresql.org/docs/17/sql-alterdefaultprivileges.html).

Evidencias locales ignoradas por Git: `temp/0066-acl-production-evidence.dpapi`, `temp/0066-acl-production-safe.json`, `temp/0066-acl-historical-safe.json`, `temp/0066-acl-reference-diff-safe.json`, `temp/0066-acl-targeted.log`, `temp/0066-acl-native.log`, `temp/0066-acl-origin-probe-safe.json`, `temp/0066-acl-controller-rehearsal-safe.json`, `temp/0066-acl-final-readonly-safe.json` y `temp/0066-acl-local-integrity-safe.json`. No se publican credenciales ni datos personales de negocio.
