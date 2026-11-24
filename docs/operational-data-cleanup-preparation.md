# Preparación de limpieza selectiva de datos operativos

Actualización vigente de preparación: [0058-final-preflight.md](0058-final-preflight.md) y [recuentos de clasificación](0058-classification-counts.json), 22/11/2026 12:24 UTC. La clasificación es una propuesta por identificadores almacenada cifrada fuera de Git, todavía no aplicada. Este informe conserva el análisis histórico; no autoriza borrados ni escrituras.

Proyecto: pfdvehcyauoncxeolcjc — ELARA Transport. Investigación de solo lectura del 21-11-2026; última comprobación 13:32:48 UTC. No se inició respaldo, limpieza ni modificación remota. Las consultas se ejecutaron dentro de transacciones READ ONLY terminadas con ROLLBACK. Solo se conservaron cantidades y metadatos de estructura; este informe NO es un respaldo de datos.

## Dictamen

**Decisión vigente del propietario:** no registrar servicios reales hasta que la separación QA/real esté implementada, aplicada y validada. La alternativa provisional de manifiesto manual descrita en el análisis histórico queda descartada. La implementación local posterior se documenta en [0058-operation-scope-local.md](0058-operation-scope-local.md); no está instalada ni activada en Supabase.

**BLOQUEADO para el reinicio operativo completo con los contratos actuales.** Identidades de Erick y Roner verificadas y protegidas; las otras tres cuentas son de prueba y requieren retirada de acceso conservando referencias. La actualización posterior incluida en este informe concreta bloqueos de reversión de recibibles, efectivo aplicado e indicadores históricos. No se propone cambiar contratos existentes, desactivar protecciones ni borrar auditoría para facilitar la limpieza.

## Inventario exacto

Los conteos siguientes pertenecen a una única instantánea REPEATABLE READ de tablas, sin filtros del frontend. Los agregados y metadatos adicionales se consultaron después; no son una instantánea global conjunta. Sesiones y actividad pueden cambiar legítimamente. Los valores QA son un mínimo observado de marcadores explícitos en metadata/notas (qa_run, qa_case, entity_alias, qa_fixture); no incluyen toda la propagación relacional ni todos los IDs históricos. Cero marcadores no demuestra que un registro sea real. Un marcador tampoco autoriza borrar identidades, catálogos o auditoría.

| Tabla | Registros | Marcadores QA observados | Tratamiento inicial |
|---|---:|---:|---|
| auth.sessions | 3 | — | Conservar; revisión de cuentas separada |
| auth.users | 5 | — | Conservar; revisión de cuentas separada |
| elara_private.driver_cash_available | 4 | — | Vista derivada; no borrar |
| elara_private.driver_cash_coverage | 9 | — | Vista derivada; no borrar |
| elara_private.driver_cash_source_usage | 4 | — | Candidato sujeto a clasificación y dependencias |
| elara_private.user_admin_requests | 0 | — | Conservar control de seguridad 0057 |
| elara_private.user_admin_rollout | 0 | — | Conservar control de seguridad 0057 |
| elara_private.user_driver_access_attempts | 0 | — | Conservar control de seguridad 0057 |
| elara_private.user_suspended_driver_links | 0 | — | Conservar control de seguridad 0057 |
| public.app_sessions | 41 | — | Conservar |
| public.app_setting_history | 8 | — | Conservar |
| public.app_settings | 8 | — | Conservar |
| public.app_users | 5 | — | Conservar |
| public.audit_logs | 379 | 190 | Conservar |
| public.cash_accounts | 12 | 7 | Candidato sujeto a clasificación y dependencias |
| public.cash_count_items | 0 | — | Candidato sujeto a clasificación y dependencias |
| public.cash_counts | 0 | — | Candidato sujeto a clasificación y dependencias |
| public.cash_discrepancies | 1 | — | Candidato sujeto a clasificación y dependencias |
| public.cash_movements | 13 | 7 | Candidato sujeto a clasificación y dependencias |
| public.cash_remittance_items | 3 | — | Candidato sujeto a clasificación y dependencias |
| public.cash_remittances | 4 | — | Candidato sujeto a clasificación y dependencias |
| public.companies | 1 | 1 | Candidato sujeto a clasificación y dependencias |
| public.company_contacts | 0 | — | Candidato sujeto a clasificación y dependencias |
| public.configurable_catalog_items | 10 | — | Conservar |
| public.configurable_catalogs | 6 | — | Conservar |
| public.customers | 4 | 1 | Candidato sujeto a clasificación y dependencias |
| public.driver_cash_source_allocations | 6 | — | Candidato sujeto a clasificación y dependencias |
| public.driver_settlement_overrides | 1 | 1 | Candidato sujeto a clasificación y dependencias |
| public.driver_vehicle_assignments | 10 | 6 | Candidato sujeto a clasificación y dependencias |
| public.drivers | 11 | 6 | Candidato sujeto a clasificación y dependencias |
| public.expense_allocations | 0 | — | Candidato sujeto a clasificación y dependencias |
| public.expense_categories | 15 | — | Conservar |
| public.expense_documents | 0 | — | Candidato sujeto a clasificación y dependencias |
| public.expense_payments | 0 | — | Candidato sujeto a clasificación y dependencias |
| public.expense_reimbursements | 0 | — | Candidato sujeto a clasificación y dependencias |
| public.expense_status_history | 5 | — | Candidato sujeto a clasificación y dependencias |
| public.expenses | 3 | — | Candidato sujeto a clasificación y dependencias |
| public.human_code_counters | 20 | — | Conservar |
| public.incident_categories | 11 | — | Conservar |
| public.incident_comments | 0 | — | Candidato sujeto a clasificación y dependencias |
| public.incident_events | 1 | — | Candidato sujeto a clasificación y dependencias |
| public.incidents | 1 | — | Candidato sujeto a clasificación y dependencias |
| public.persons | 16 | 6 | Candidato sujeto a clasificación y dependencias |
| public.receivable_allocations | 1 | — | Candidato sujeto a clasificación y dependencias |
| public.receivable_collection_attempts | 0 | — | Candidato sujeto a clasificación y dependencias |
| public.receivable_notes | 0 | — | Candidato sujeto a clasificación y dependencias |
| public.receivable_status_history | 4 | — | Candidato sujeto a clasificación y dependencias |
| public.receivables | 3 | 1 | Candidato sujeto a clasificación y dependencias |
| public.roles | 3 | — | Conservar |
| public.service_assignments | 18 | — | Candidato sujeto a clasificación y dependencias |
| public.service_cancellations | 2 | — | Candidato sujeto a clasificación y dependencias |
| public.service_closures | 13 | — | Candidato sujeto a clasificación y dependencias |
| public.service_driver_progress | 7 | — | Candidato sujeto a clasificación y dependencias |
| public.service_events | 33 | — | Candidato sujeto a clasificación y dependencias |
| public.service_financial_status_history | 9 | — | Candidato sujeto a clasificación y dependencias |
| public.service_financials | 15 | 7 | Candidato sujeto a clasificación y dependencias |
| public.service_locations | 32 | — | Candidato sujeto a clasificación y dependencias |
| public.service_passengers | 9 | — | Candidato sujeto a clasificación y dependencias |
| public.service_payment_allocations | 9 | — | Candidato sujeto a clasificación y dependencias |
| public.service_payments | 9 | 6 | Candidato sujeto a clasificación y dependencias |
| public.service_price_components | 12 | 1 | Candidato sujeto a clasificación y dependencias |
| public.service_snapshots | 0 | — | Candidato sujeto a clasificación y dependencias |
| public.service_status_history | 40 | 21 | Candidato sujeto a clasificación y dependencias |
| public.services | 16 | 7 | Candidato sujeto a clasificación y dependencias |
| public.settlement_items | 7 | — | Candidato sujeto a clasificación y dependencias |
| public.settlement_payments | 0 | — | Candidato sujeto a clasificación y dependencias |
| public.settlement_rules | 2 | — | Conservar |
| public.settlement_status_history | 13 | — | Candidato sujeto a clasificación y dependencias |
| public.settlements | 7 | 6 | Candidato sujeto a clasificación y dependencias |
| public.suppliers | 0 | — | Candidato sujeto a clasificación y dependencias |
| public.user_driver_links | 3 | — | Candidato sujeto a clasificación y dependencias |
| public.user_roles | 6 | — | Conservar |
| public.vehicle_document_types | 4 | — | Conservar |
| public.vehicle_documents | 40 | 24 | Candidato sujeto a clasificación y dependencias |
| public.vehicle_external_owners | 0 | — | Candidato sujeto a clasificación y dependencias |
| public.vehicle_maintenance_records | 0 | — | Candidato sujeto a clasificación y dependencias |
| public.vehicle_odometer_readings | 0 | — | Candidato sujeto a clasificación y dependencias |
| public.vehicle_status_reasons | 7 | — | Conservar |
| public.vehicle_technical_incidents | 0 | — | Candidato sujeto a clasificación y dependencias |
| public.vehicles | 10 | 6 | Candidato sujeto a clasificación y dependencias |
| storage.buckets | 2 | — | Conservar configuración; verificar archivos |
| storage.objects | 0 | — | Conservar configuración; verificar archivos |

## Resumen por área y clasificación

- Clientes: 3 particulares, 1 empresarial; 1 empresa, 0 contactos. Personas compartidas: 16, de las que 5 están vinculadas a usuarios de aplicación. No borrar personas por aparecer como cliente/conductor: revisar también usuarios, contactos, pasajeros y titulares/proveedores.
- Conductores: 7 internos y 4 colaboradores externos; 10 vínculos vehículo-conductor, 3 vínculos usuario-conductor. Ocho conductores están referenciados como actores por auditoría. Conservar sus registros mientras se conserve la FK y la auditoría; la inactivación/archivo sería una decisión futura, no una limpieza ejecutada.
- Vehículos: 10, 40 documentos de metadatos, 0 referencias Storage en documentos. No hay mantenimiento, lecturas de odómetro, incidencias técnicas ni propietarios externos.
- Servicios: 16; 18 asignaciones, 7 progresos, 13 cierres, 2 cancelaciones, 40 cambios de estado, 33 eventos, 32 ubicaciones y 9 pasajeros. Portal Conductor utiliza estas mismas tablas, no una copia independiente. El portal financiero utiliza caja, pagos y liquidaciones compartidos.
- Finanzas de servicios: 15 fichas financieras, 12 componentes de precio, 9 cobros y 9 aplicaciones; 9 cambios financieros. Cuentas por cobrar: 3, 1 aplicación y 4 cambios de estado.
- Gastos: 3, 5 cambios de estado; cero pagos, reembolsos, documentos y asignaciones de gasto.
- Liquidaciones: 7, 7 componentes, 13 cambios de estado, 0 pagos; 1 excepción de reparto por conductor. Las 2 reglas de liquidación son configuración financiera que debe conservarse y revisarse, no datos eliminables por defecto.
- Caja: 12 cuentas (1 central activa, 1 central suspendida, 1 administrativa activa y 9 de conductor activas), 13 movimientos, 4 remesas, 3 detalles, 1 discrepancia, 6 asignaciones de origen de efectivo, 4 registros privados de consumo. Cero arqueos y detalles de arqueo. No eliminar la caja central necesaria ni seleccionar automáticamente la antigua suspendida como sustituto.
- Identidad: 5 cuentas Auth, 5 identidades Auth, 5 usuarios de aplicación, 6 asignaciones activas de rol: 2 Superadministrador, 1 Administrativo y 3 Conductor. No significa seis personas distintas. Ninguna cuenta tiene los marcadores QA examinados en user_metadata; dos correos coinciden con un patrón de pruebas, que NO demuestra que sean descartables. No se guardaron correos ni nombres. Confirmar privadamente el UUID del propietario y administradores necesarios antes de cualquier autorización futura; de momento preservar las cinco cuentas, sus roles y vínculos.
- Sesiones: 3 Auth y 41 de aplicación en la instantánea; preservar, no invalidar ni intentar congelar mediante cambios de sesión. MFA: 0 factores.
- Auditoría: 379 registros, incluidos al menos 190 marcados QA. Conservar también los QA por trazabilidad; no vaciar ni reescribir old_data/new_data.
- Storage: 2 buckets privados, 0 objetos registrados. Comprobación adicional: 0 subidas multipart, 0 partes multipart, 0 buckets vectoriales, 0 índices vectoriales y 0 buckets analíticos. No se descargaron archivos ni se auditó físicamente el backend de almacenamiento; comprobar cualquier almacenamiento externo antes del cierre definitivo.
- Configuración: 8 parámetros, 8 registros de historial, 6 catálogos/10 ítems, 15 categorías de gastos, 11 de incidencias, 4 tipos documentales, 7 motivos de vehículo y 20 contadores de códigos. Conservar todos inicialmente; no reiniciar numeración ni reutilizar referencias que aparecen en auditoría.
- Esquema/migraciones: 59 entradas de historial; presentes 20261116005500, 20261117005600 y 20261120005700. Cero activaciones habilitadas en 0057, sus cuatro tablas administrativas vacías. Edge existente: driver-portal-access ACTIVE v1, verify_jwt=true. No se desplegó ni activó user-administration.

Los registros operativos son declarados ficticios por el propietario, pero la evidencia técnica no permite clasificar inequívocamente cada fila ni cada identidad. Requieren aprobación por IDs de un manifiesto de alcance; nunca usar búsqueda de texto o patrones de correo como autorización de borrado. Reutilizar como evidencia auxiliar el baseline QA congelado y los IDs de src/js/operational-data.js; ese filtro visual no es un inventario completo ni un contrato de limpieza.

## Saldos que deben reconciliarse

Saldos contables calculados desde tablas base como opening_balance + entradas - salidas (misma regla de la vista existente), exclusivamente EUR:

| Grupo | Cuentas | Apertura | Saldo contable |
|---|---:|---:|---:|
| Administrativa activa | 1 | 0 | 1000 |
| Central activa | 1 | 0 | 30 |
| Conductores activos | 9 | 0 | 375 |
| Central suspendida | 1 | 0 | 0 |

Total contable: 1405 EUR, a partir de 1435 EUR de entradas y 30 EUR de salidas. Es saldo de libro, no efectivo verificado ni disponibilidad después de reservas. Pendientes almacenados: cuentas por cobrar 230 EUR; gastos 160 EUR; liquidaciones 545 EUR. Estos importes pueden solaparse económicamente: no sumarlos como deuda total. Conservar evidencia del corte y verificar importe por cuenta, reservas, consumos y remesas en el ensayo aislado.

Las vistas administrativas y v_integrity_summary devolvieron cero filas porque exigen contexto rls_is_admin(); **esto no demuestra ausencia de anomalías ni saldo cero**. No se suplantó una sesión ni se alteraron claims. Los conteos se obtuvieron de tablas base. La comprobación integral futura debe evaluar las condiciones de las vistas con consultas de solo lectura o con un contexto autorizado existente, sin abrir/cerrar sesiones automáticamente.

## Dependencias y bloqueos reales

- La mayoría de FKs de negocio son ON DELETE RESTRICT; las restantes NO ACTION también impiden huérfanos. Ningún borrado general en cascada resulta apropiado.
- Auditoría -> actor_driver_id -> drivers -> persons: 8 conductores protegidos por trazabilidad; auditoría también referencia identidades y sesiones/actores. Conservar el cierre transitivo de las referencias protegidas.
- Auth users -> app_users -> user_roles/app_sessions/user_driver_links; persons puede compartirse con customers/drivers. Relaciones de autoría created_by/updated_by y similares obligan a conservar usuarios aunque sus datos de negocio se retiren.
- Incidencias y sus comentarios/eventos referencian servicios, clientes, conductores, vehículos, cobros, caja, gastos, recibibles y liquidaciones.
- Liquidaciones -> componentes -> servicios/asignaciones/finanzas/gastos/excepciones; pagos e historiales dependen de cabeceras. Asignaciones de efectivo enlazan remesas/liquidaciones/movimientos; consumo privado también referencia movimientos.
- Recibibles -> aplicaciones -> cobros/aplicaciones financieras; historial financiero puede referenciar pagos. Componentes de precio y aplicaciones disparan recálculos.
- Caja -> movimientos -> cobros/servicios/remesas/arqueos; detalles de remesas referencian movimientos. Reversiones referencian movimientos originales: respetar la cadena de referencias. Documentos de vehículo/gasto pueden referenciar el documento que los sustituye.
- Servicios -> historial/eventos/snapshots/cierres/cancelaciones/progreso/asignaciones/ubicaciones/pasajeros; servicios dependen de clientes, y asignaciones de conductores, vehículos y vínculos vehículo-conductor.
- Los triggers prevent_cash_movement_changes, prevent_cash_record_delete, prevent_receivable_delete, prevent_expense_delete, prevent_settlement_delete y prevent_service_append_only_changes rechazan borrados físicos. También hay protecciones sobre finanzas, historial de recibibles/gastos/liquidaciones, auditoría, incidencias y servicios con historial. Los triggers de recálculo/auditoría hacen que el orden de FKs por sí solo no sea un procedimiento seguro.

La anulación mediante contratos normales conserva registros e historia; no consigue módulos físicamente vacíos. La limpieza física excepcional requiere diseño y autorización específica, ensayo sobre copia y compatibilidad con las protecciones de retención. No se ha creado un bypass ni SQL destructivo.

## Respaldo verificable propuesto — no iniciado

1. Acordar un corte sin operaciones de negocio ni nuevas altas. No cerrar sesiones del propietario. Identificar por UUID al propietario y el conjunto de conservación; registrar solo en almacenamiento seguro restringido, fuera de Git/OneDrive público y del frontend.
2. Verificar plan, retención y disponibilidad real de backup/PITR administrado. No se ha comprobado esa cobertura en este trabajo. Un respaldo Git no cubre datos. Solicitar autorización separada para producir y custodiar copia.
3. Crear copia lógica consistente de datos y estructura con herramienta/versión compatible con PostgreSQL 17, credenciales existentes gestionadas de forma segura y conexión TLS verify-full/certificado aprobado. Incluir explícitamente public, elara_private, auth, metadatos Storage y supabase_migrations; comprobar exclusiones por defecto del CLI y permisos sobre esquemas gestionados. Incluir secuencias/contadores, extensiones, propietarios, ACL, políticas, funciones, triggers y relaciones. Si alguna tabla/esquema gestionado no puede exportarse, no declarar la copia completa: complementar con recuperación administrada verificable.
4. Utilizar una instantánea consistente para datos relacionados. Si la herramienta separa esquema/datos/roles, mantener el corte sin DDL y registrar versiones/horas; no asumir consistencia entre dumps independientes. Los secretos contenidos en Auth y sesiones exigen cifrado, ACL y acceso mínimo: no imprimirlos ni subir el dump al repositorio. Inventariar cobertura sin mostrar sus valores.
5. Respaldar archivos Storage separadamente por API, con bytes, bucket/ruta, tamaño y SHA-256, cuando existan; preservar configuración de buckets/políticas. Actualmente no hay objetos registrados. El backup de base de datos solo incluye metadatos Storage, no los archivos. Registrar configuración Auth, redirects, plantillas y funciones desplegadas por separado; custodiar secretos en el gestor seguro, no en el informe ni dumps compartidos.
6. Producir manifiesto cifrado de archivos, tamaños, hashes, versión de herramientas y conteos por tabla, incluyendo conjuntos protegidos y cantidades por moneda/cuenta. Verificar archivo legible y contenido listado, no solo que el comando terminó.
7. Restaurar primero en entorno aislado compatible, sin correos, webhooks ni acceso a producción. Validar esquema y datos completos, PK/FK/checks, secuencias, RPC/ACL/RLS, migraciones, conteos y hashes canónicos fijando timezone/serialización. Toda excepción para restaurar datos gestionados debe revisarse específicamente; no trasladar automáticamente comandos genéricos que desactivan triggers a producción. Ensayar allí la limpieza y su recuperación completa, demostrando que no se envían invitaciones ni cambian identidades distintas. Prueba de autenticación solo con cuenta aislada autorizada y controles multirrol; no reutilizar sesiones de producción.
8. Recuperación: ante fallo previo al COMMIT, rollback de la transacción de limpieza; ante COMMIT incierto, consultar estado, no reintentar. Ante fallo confirmado posterior, detener escrituras de negocio y restaurar copia validada de forma consistente con autorización expresa. No reinsertar tablas financieras parcialmente ni mezclar datos previos/posteriores. Una restauración completa puede revertir actividad posterior y afectar sesiones; documentar alcance y posible nueva autenticación, sin prometer conservación de sesiones a través de cualquier restauración.

Referencias oficiales consultadas: https://supabase.com/docs/guides/platform/backups y https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore. Las copias de base no incluyen bytes de Storage ni todos los aspectos de configuración del proyecto. No se ha ejecutado ningún comando de respaldo/restauración.

## Secuencia propuesta de limpieza — condicionada, no ejecutable todavía

1. Resolver identidad propietaria/administradores y aprobar manifiesto exacto de IDs ficticios, IDs protegidos y cierres transitivos. Revisar especialmente las 5 cuentas Auth, 5 personas compartidas, 3 vínculos de portal, 8 conductores ligados a auditoría, caja central y reglas/excepciones financieras. Las cuentas Auth quedan fuera del alcance de limpieza; cualquier futura retirada sería otro procedimiento autorizado.
2. Elegir resultado de retención: conservar registros mínimos referenciados e inactivarlos mediante contrato autorizado, o diseñar una solución excepcional revisada para archivo/retención compatible con estructura y auditoría. No prometer cero conductores mientras existan las FKs actuales. Este punto bloquea una limpieza física total.
3. Tras autorización separada: obtener respaldo completo y superar restauración/limpieza/reversión aisladas. Registrar cantidades y huellas del corte con los cambios dinámicos de sesiones tratados aparte.
4. Compilar el orden por filas desde el grafo de FKs real, incluidas autorreferencias y triggers; eliminar solo IDs autorizados y abortar ante cualquier dependencia fuera de alcance. Orden conceptual de descendientes a padres: comentarios/eventos/incidencias; historiales y componentes financieros dependientes; asignaciones/consumos de efectivo y detalles de remesas; componentes/pagos de liquidaciones y liquidaciones; detalles de recibibles/gastos; movimientos/remesas/arqueos según referencias; cobros/aplicaciones/componentes/fichas financieras; historiales y detalles de servicios, asignaciones y servicios; documentos y vínculos vehículo-conductor; entidades de negocio aprobadas, contactos/empresas/clientes; personas no compartidas al final. NO es un orden SQL listo: los bloqueos de retención y recálculos requieren resolver el mecanismo antes, y la dependencia exacta entre filas determina el orden final.
5. Preservar cuentas/catálogos/reglas/contadores/auditoría y sus referencias. Cuentas de caja necesarias pueden permanecer con saldo cero; no exigir vaciar cash_accounts. No usar anulación/reversión como supuesto equivalente a eliminar toda la actividad histórica.
6. En futura ejecución autorizada, usar operación acotada y transaccional cuando sea compatible, límites de bloqueo y comprobaciones previas/posteriores dentro del mismo corte. No TRUNCATE CASCADE, no reset de proyecto, no desactivación masiva de RLS/triggers, no operaciones de 0057 ni cuentas Auth. Revisar por separado archivos externos: borrados Storage no participan en la transacción PostgreSQL y necesitan fase y recuperación propias.
7. Antes de comenzar actividad real: verificar cero registros operativos eliminables restantes, cero cobros/movimientos/remesas/reservas/consumos ficticios, cero pendientes financieros y cero saldos por moneda/cuenta conservada; comprobar integridad sin huérfanos, coincidencia de estructura/ACL/RLS/RPC/migraciones/configuración y permanencia inerte de 0057. Toda excepción conservada debe aparecer expresamente en acta, no ocultarse mediante filtros QA.
8. Validación autenticada final por propietario: acceso Superadministrador, roles, navegación y módulos/portales coherentes, sin crear datos ficticios nuevos. Comparar auditoría y referencias protegidas; aceptar solo nuevas entradas esperadas si el procedimiento futuro incorpora trazabilidad. Si no se cumple, no iniciar operación real.

## Pendientes y límites

No hay clasificación completa por fila, copia restaurada ni mecanismo autorizado compatible con retención. La coincidencia de dos correos con patrón QA y los marcadores user_metadata son indicios editables, no pruebas de identidad ni autorización. No se inspeccionaron bytes de Storage externo ni cobertura real de PITR. No se modificaron usuarios, roles, sesiones, frontend, estructura ni configuración. La preparación puede continuar con las decisiones indicadas; **no hay autorización ni procedimiento listo para ejecutar borrados**.

## Actualización: identidades protegidas, retención y viabilidad del reinicio

Revisión de solo lectura posterior al inventario, 21-11-2026. Esta sección sustituye la incertidumbre anterior sobre quiénes deben conservar acceso: el propietario ha confirmado que únicamente Erick y Roner son cuentas reales, y que la actividad operativa es ficticia. No convierte esa confirmación en autorización de escritura. Los conteos del inventario anterior siguen siendo evidencia de su corte, no una copia de seguridad.

### Identidades reales verificadas y protegidas

Se buscó cada nombre completo en persons y se verificó una coincidencia única enlazada por app_users.person_id y app_users.auth_user_id con auth.users.id, además de sus asignaciones de roles vigentes. No se utilizó el correo como identificador. Auth no contiene nombre completo corroborable en user_metadata (solo email_verified): la atribución personal se apoya en persons, la relación de claves y la confirmación del propietario; no constituye verificación documental de identidad.

| Cuenta | Auth ID | app_users.id | persons.id |
|---|---|---|---|
| Erick De Aquino | f76fbd6c-f77d-49a5-8a4e-b2f02671a690 | 3b679ac4-c24f-4cd6-9a99-f0718c0d2b67 | e3c48f09-009d-4cc4-9528-3da0ef387355 |
| Roner De Aquino | 08fe9ff9-4f09-4d35-820f-5568f8414b99 | 75d760ec-aead-48df-84e9-4d4999ce9a59 | 2be6dbe9-2cf7-4371-a69c-683c6266d9ef |

| Cuenta | Rol protegido | user_roles.id |
|---|---|---|
| Erick | administrativo | 6159fa3c-a087-4c74-9a2b-a2b1bd647dd5 |
| Erick | superadmin | 80a31bf1-3046-44d5-94b6-a6d45fa37a61 |
| Roner | superadmin | 7fdb7d8a-373e-491a-91eb-ecbbc23d6870 |

Ambas personas y usuarios están activos; las tres asignaciones están activas, ya iniciadas y sin fecha final. Ninguna de las dos cuentas está bajo una prohibición Auth vigente. Erick conserva contexto predeterminado administrativo y Roner superadmin. No cambiar estos contextos ni recrear cuentas/roles.

En la lectura: Erick tenía 2 filas de sesión Auth y 2 sesiones de aplicación no terminadas y no vencidas; Roner, 0 y 0. Son cantidades, no prueba exhaustiva de validez de cada sesión ni necesidad de abrir una nueva. Preservar todas sus sesiones y las relaciones de autenticación; no cerrar sesiones para preparar el corte ni copiar tokens al informe.

### Tres cuentas de prueba: retirar acceso, conservar historia

| Cuenta de prueba | Auth ID | app_users.id | persons.id | Referencias de auditoría como actor app/Auth |
|---|---|---|---|---:|
| QA Driver A | ce04f849-83cf-4e97-befe-d1c352e48aca | 20000000-0000-4000-8000-000000000003 | 11000000-0000-4000-8000-000000000001 | 17 |
| QA Driver B | a97ed869-c579-49e4-ae5a-28bda8574bef | 20000000-0000-4000-8000-000000000004 | 11000000-0000-4000-8000-000000000002 | 0 |
| Conductor Prueba ELARA | 380bc29f-df25-4e27-bb9d-ca4115eea919 | bdfbc093-c962-41e5-a996-0e7d842f9d24 | 2d28bae2-4e24-424e-86e2-6f3e33e2d6a1 | 13 |

Los tres usuarios están activos, tienen rol conductor activo y un vínculo usuario-conductor activo. No son candidatos a seguir con acceso. Son candidatos a retirada administrativa, no a borrado físico automático. QA Driver B no aparece como actor en auditoría, pero sí tiene rol, vínculo y persona: cero referencias de auditoría no equivale a ausencia de dependencias.

Vínculos a tratar mediante el contrato 0051, con motivo e idempotencia:
- QA Driver A -> driver 30000000-0000-4000-8000-000000000001.
- QA Driver B -> driver 30000000-0000-4000-8000-000000000002.
- Conductor Prueba ELARA -> driver c961ef4b-a855-4f64-b1f3-3cd476a108e9.

La función instalada admin_revoke_driver_portal_access(uuid,uuid,text), inspeccionada sin ejecutarla, cierra el vínculo, revoca conductor, inactiva al usuario si no tiene otro rol y termina sus sesiones de aplicación del contexto conductor. Registra recibo para invalidar invitaciones previas. Los tres solo tienen conductor, por lo que es la vía existente pertinente para retirar acceso a ELARA preservando referencias. Requiere autorización futura, sesión Superadministrador y preflight por cada objetivo; no se ha llamado a ninguna RPC de escritura.

Esto NO elimina ni bloquea por sí mismo la identidad Supabase Auth ni revoca necesariamente todas sus sesiones/tokens Auth. Si “solo dos usuarios con acceso” incluye impedir también iniciar sesión en Auth (no solo acceder a ELARA), se necesitará una operación administrativa Auth de bloqueo y revocación específica, con nueva autorización y verificación de expiración/validación de tokens. No borrar cuentas Auth: dos están referenciadas directamente por auditoría. No activar 0057 para este fin; sus cinco operaciones siguen deshabilitadas.

### Qué protegen los 379 registros de auditoría

La cifra permanece en 379 durante esta revisión. Se inspeccionaron únicamente conteos, IDs de referencias y definición del trigger; no se extrajeron old_data/new_data, IP, agentes ni tokens.

- 366 filas tienen actor_app_user_id y 366 actor_auth_user_id; 30 tienen actor_driver_id, distribuidas entre 8 conductores distintos. Son dimensiones solapadas, no cantidades para sumar.
- Reparto como actor app: Erick 325, Roner 11, QA Driver A 17 y Conductor Prueba ELARA 13. Las otras 13 filas no tienen actor_app_user_id.
- Los 379 entity_id son referencias genéricas de entidad, no claves foráneas a cada tabla de negocio. Aparecen servicios (53), sesiones (50), asignaciones (37), documentos de vehículo (36), estados de servicio (21), finanzas (18) y otras 26 categorías. Que una entidad aparezca aquí no implica una FK física hacia ella.
- Las únicas FKs de audit_logs son actor_app_user_id -> app_users, actor_auth_user_id -> auth.users y actor_driver_id -> drivers, todas ON DELETE RESTRICT.
- prepare_audit_log rechaza UPDATE y DELETE: auditoría append-only. No se deben poner actores a NULL, reescribir snapshots, borrar eventos ni moverlos fuera de la tabla para desbloquear borrados.
- Conservar las cuentas Auth/app_users de actores, sus personas y los 8 conductores actor, además del cierre de dependencias necesario. Las identidades históricas no necesitan conservar autorización activa. Los vínculos y roles pueden quedar revocados/inactivos mediante contratos que conserven sus filas.
- La auditoría genérica puede conservar el snapshot de una entidad retirada, si el contrato permite retirarla y se conserva un índice de correspondencia en el respaldo. No hay autorización de borrado derivada de esta posibilidad.

### Clasificación para retención y posible retirada

| Clase | Tratamiento compatible |
|---|---|
| Erick/Roner, sus personas, roles, autenticación y sesiones | Protección expresa; ninguna modificación |
| Las otras 3 identidades | Retirada de acceso mediante 0051; mantener registros históricos, bloqueo Auth aparte si se autoriza |
| Auditoría y historiales append-only, movimientos, recibibles, gastos, liquidaciones y finanzas protegidas | Conservar físicamente; transiciones/reversiones exclusivamente cuando exista contrato y se cumplan restricciones |
| 8 conductores actor y personas compartidas/dependientes | Conservar referencias; posible inactivación si su contrato y asignaciones lo permiten |
| Documentos de vehículo (40 metadatos), ubicaciones/pasajeros y entidades no protegidas | Candidatos estructurales a retirada únicamente tras demostrar ausencia de FKs entrantes o resolver descendientes; no hay aquí un contrato general aprobado de eliminación |
| Catálogos, configuración, caja central necesaria, reglas, contadores y migraciones | Conservar; no usar como forma de compensar datos de prueba |
| Archivado | No se identificó contrato de archivo global ni frontera contable de arranque; exportar una copia no elimina la influencia de las filas que permanecen |

No se certifica un número de filas físicamente eliminables sin ensayo y autorización de un procedimiento por ID: ausencia de trigger DELETE en una tabla no demuestra permisos, integridad de negocio o existencia de una RPC de borrado. No proponer escrituras directas para suplir esos contratos.

### Limitaciones exactas del reinicio con los contratos actuales

Estado observado: 13 servicios completed, 2 cancelled y 1 in_progress; 9 cobros completed; gastos: 2 draft y 1 approved; liquidaciones: 1 draft y 6 generated; remesas: 2 submitted y 2 verified; recibibles: 2 open y 1 partial.

1. **Servicios/reportes:** cancel_service permite cancelar el in_progress si cumple sus guardas, pero rechaza completed y los demás terminales. reports.js incluye cierres terminales y cancelados y distribuye tipos por fecha programada. Cancelar no elimina la historia ni garantiza cero indicadores históricos. Una fecha de inicio seleccionada puede limitar un informe, pero no es una solución global ni neutraliza saldos.
2. **Cobros/recibibles:** reverse_service_payment solo admite completed, cambia a reversed y genera contramovimiento cuando corresponde; Reportes deja de contar cobros no completed. Sin embargo, annul_receivable_payment(uuid,text) es un stub que llama secure_not_implemented: no existe reversión aprobada de receivable_allocations. Hay 1 aplicación de recibible. Revertir cobros no basta para cancelar la deuda ficticia y puede incrementar pendientes. Tampoco se encontró una RPC pública efectiva de cancelación o baja de recibible en el inventario de funciones.
3. **Caja:** hay 2 asignaciones reserved para settlement_offset por 170 EUR, 2 applied a remesas por 30 EUR y 2 released por 30 EUR; el consumo privado allocated_amount suma 200. guard_cash_reversal impide revertir efectivo con asignaciones no released; guard_cash_allocation solo permite cambiar una asignación reserved a applied/released y bloquea DELETE. Una applied no puede simplemente liberarse. Dos remesas están verified. No se identificó un contrato público de deshacer esas verificaciones/aplicaciones. Revertir todos los movimientos o ingresar un ajuste genérico no garantiza reconciliación de orígenes, reservas y remesas.
4. **Gastos/liquidaciones:** cancel_settlement admite draft/generated/submitted, estados de las 7 actuales; cancel_expense admite draft/submitted/approved, exige liberar bloqueos por liquidación y ausencia de pagos/reembolsos completados (ambos son cero en el inventario). Son vías potenciales para retirar resultados vigentes, sujetas a triggers de economía, reservas y ensayo local. No afirmar que todos los cálculos almacenados quedarán en cero solo por cambiar estado.
5. **Acceso:** 0051 permite retirar acceso ELARA a los tres usuarios conductor conservando historia. No equivale a bloqueo Auth; la desactivación de 0057 se mantiene íntegra.

**Conclusión:** no existe una secuencia completa compatible con los contratos actuales que garantice simultáneamente cero resultados ficticios en todos los periodos, cero deuda/caja/reservas ficticias y solo dos identidades con autenticación permitida. No se recomienda ocultar filas, crear un “saldo inicial” compensatorio ni marcar todo como QA para aparentar un reinicio.

### Estrategia concreta propuesta, sin cambiar contratos

A. Conservar el historial y todas las identidades referenciadas. Preparar manifiesto de protección con los UUID anteriores y de retirada de acceso con los tres vínculos 0051; excluir expresamente sesiones y roles de Erick/Roner de toda operación futura.

B. Ensayar sobre copia restaurada los contratos existentes: revocación 0051 de los tres conductores, cancelación de liquidaciones elegibles antes de gastos vinculados y cancelación del servicio no terminal cuando proceda. Medir cada resultado y sus efectos financieros reales; detener ante reservas o dependencias no resueltas. Estas actuaciones son parciales y no autorizadas todavía.

C. No iniciar neutralización financiera en producción mientras la aplicación de recibible y las asignaciones applied carezcan de reversión/conciliación aprobada. No hay una “segunda fase” SQL de borrado preparada. Presentar esas carencias como decisión de alcance separada; cualquier futuro contrato de conciliación, archivo o frontera contable necesitará diseño, pruebas y autorización propios. No alterar contratos existentes como atajo.

D. Definir aceptación de reinicio solo después de solucionar las carencias: por cada moneda y cuenta, cero saldo de prueba y cero reserva/consumo pendiente; recibibles sin deuda ficticia; gastos/liquidaciones excluidos económicamente mediante estado y reglas reales; informes sin actividad ficticia en el ámbito operativo aprobado. Los informes históricos deben seguir representando la historia conservada salvo que exista una futura frontera de archivo definida y autorizada.

### Respaldo y recuperación: criterios de aprobación

Mantiene vigencia el procedimiento de ocho pasos anterior, con estos requisitos concretos:
- Solicitar autorización separada antes de exportar datos y definir custodia cifrada fuera del repositorio y de sincronización compartida; el dump Auth puede contener hashes de contraseña, identidades y material de sesiones. No mostrarlo ni registrarlo en logs.
- Cobertura explícita de esquema y datos public/elara_private/auth/storage/supabase_migrations, secuencias, ACL/RLS, funciones/triggers, extensiones y relaciones. Verificar permisos y exclusiones de la versión instalada de la herramienta antes de usarla; un dump por defecto no basta.
- Auth: incluir users, identities y tablas auxiliares necesarias para recuperar cuentas y factores; conservar dependencias con app_users. La copia de base no equivale a exportar Site URL, redirects, proveedores, plantillas o secretos de plataforma: inventariarlos y custodiar lo necesario de forma segura. No resetear contraseñas para obtener el backup.
- Storage: metadatos y configuración de los 2 buckets privados; en el inventario hay 0 objetos y 0 multipart. Recontar en el corte y descargar bytes por API únicamente si aparecen objetos, con tamaños y hashes por archivo.
- Verificar cobertura de backup administrado/PITR y disponibilidad de un punto previo: no se ha comprobado y no se presupone. Puede complementar una copia lógica validada.
- Una instantánea consistente de datos relacionados; manifiesto con versión, hora UTC, conteos, hashes canónicos, inventario de FK y esquema. Asegurar que se puede descifrar y leer la copia.
- Restauración de prueba aislada compatible con PostgreSQL 17/Supabase, sin salida a producción, correos ni webhooks y sin reutilizar tokens de producción. Verificar filas, relaciones, restricciones, funciones, políticas, contadores, migración 0057 inerte y las dos identidades protegidas. Probar acceso únicamente mediante credenciales aisladas autorizadas.
- Ensayar la secuencia parcial y demostrar vuelta al estado respaldado, incluidos importes por cuenta/moneda y todas las referencias de auditoría. Registrar evidencia y tiempo de recuperación. Una restauración no probada no es respaldo suficiente.
- Ante fallo futuro, rollback antes de COMMIT; si es incierto, verificar primero. Tras COMMIT, detener actividad y solicitar restauración autorizada coherente, no reinsertar fragmentos financieros. No prometer que una restauración conserva sesiones vivas ni actividad posterior al corte.

No se ha exportado, descargado, restaurado ni validado ninguna copia real durante esta intervención.

### Autorizaciones adicionales necesarias y dictamen

Requieren autorización distinta: creación/custodia del respaldo real y ensayo de restauración; revocaciones 0051 y cualquier anulación/reversión con efecto económico; bloqueo/revocación Auth de las tres cuentas de prueba si se exige solo dos cuentas con autenticación; diseño de las operaciones financieras faltantes; cualquier archivo/borrado físico o tratamiento de auditoría. Ninguna se considera autorizada por este informe.

**Dictamen: BLOQUEADO para el reinicio operativo completo con los contratos actuales.** Identidades protegidas resueltas y retirada de acceso ELARA técnicamente preparada para ensayo; quedan bloqueos comprobados en reversión de recibibles, efectivo aplicado y exclusión íntegra de históricos en informes. No se modificaron contratos, usuarios, roles, sesiones ni datos remotos. Solo se actualizó este documento.

## Apertura diciembre 2026 y separación de ejercicios — plan excepcional

Decisión del propietario: cierre de pruebas el 30/11/2026; inicio formal real el 01/12/2026 a las 00:00:00 Europe/Madrid. Diciembre es operación real; enero inicia otro ejercicio. Esta sección sustituye la antigua premisa “todo lo existente es ficticio” para cualquier alta o cambio futuro: **ningún registro nuevo ni ambiguo puede eliminarse por fecha**.

### Dictamen y evidencia del estado actual

**APTO CON CONDICIONES para preparar y proteger reservas reales anticipadas; BLOQUEADO todavía para certificar una apertura financiera limpia con el software actual.** La fecha objetivo es técnicamente viable si se implementan y ensayan las condiciones siguientes antes del corte; no es una garantía de plazo ni autorización de despliegue.

Lectura remota del 21-11-2026, transacción READ ONLY terminada con ROLLBACK:
- 16 servicios totales; 0 programados en diciembre y 0 creados antes del corte con programación posterior al corte en ese momento. Esto no dice que no existan compromisos comerciales fuera de la aplicación ni clasifica por sí mismo los 16 servicios.
- create_service(uuid,text,timestamptz,text,text,text,text,text,text,text) acepta programación futura y devuelve service_id/human_code; crea ubicaciones, pasajero opcional, ficha financiera y auditoría. No se ejecutó.
- services no tiene origen QA/real explícito; notes/internal_notes no son una clasificación controlada. No se encontró campo de ejercicio fiscal o fecha económica/factura en ese contrato.
- El filtro QA actual vive en src/js/operational-data.js, basado en marcadores/IDs y propagación a hijos. No constituye separación contable ni barrera en servidor. checkDriverScope también bloquea el portal financiero si detecta caja contaminada: adaptar solo Reportes no bastaría.
- Reportes ya usa Europe/Madrid y filtros por rango; cuenta cobros completed por paid_at, gastos approved por expense_date y cierres por sus fechas reales. Carece de selector/contrato formal de ejercicio fiscal y origen operativo. No hay módulo de facturación fiscal acreditado en las fuentes revisadas.
- 0057 continúa registrada; no se activó ni modificó ninguna operación.

### Protección inmediata de reservas reales de noviembre

Antes del primer registro real:
1. Suspender toda idea de limpieza automática, por fecha, nombre, UUID histórico o ausencia de marcador QA. Mantener congelada cualquier retirada de dependencias hasta clasificación; no se necesita ejecutar un borrado para avanzar.
2. Confirmar servicio real y sus cliente, conductor, vehículo y condiciones contra el compromiso comercial. No seleccionar identidades QA por conveniencia. Si un activo real reutiliza un ID con marcador QA, detener esa alta/asignación hasta resolver clasificación mediante contrato autorizado; no borrar marcadores a mano ni duplicar personas automáticamente.
3. Preparar registro de protección controlado por el propietario, fuera de datos de muestra y con acceso restringido: proyecto, service_id exacto obtenido de la respuesta confirmada, human_code auxiliar, origen declarado real, fecha de clasificación, aprobador, versión y dependencias. No guardar datos personales comerciales innecesarios en documentación Git.
4. Congelar por defecto TODAS las altas no clasificadas y sus dependencias frente a limpieza, incluida una alta cuyo resultado sea incierto. No reintentar una creación incierta sin consultar el resultado y la idempotencia real del contrato. El manifiesto debe renovarse con cada alta/cambio; no usar una foto fija de los 16 servicios como futura lista de borrado.

Medida provisional permitida conceptualmente: registro por el flujo existente, confirmación humana inmediata del ID y manifiesto de protección, sin limpieza ni operaciones financieras de transición. El manifiesto externo no es atómico con la RPC ni hace que los indicadores actuales sean fiables; si no puede garantizarse su mantenimiento, el alta debe esperar a la clasificación en servidor. No se ha creado tal manifiesto de servicios reales ni se han registrado reservas en esta intervención.

**Antes de mezclar cobros, reservas de efectivo o gastos reales con datos QA**, debe existir separación en servidor y cuentas de ámbito real correctamente habilitadas. Para operación normal con garantías, la opción recomendada es clasificar el alta en su misma transacción mediante el contrato nuevo propuesto, sin depender del manifiesto manual. No afirmar que los informes publicados actuales están limpios mientras esto no esté desplegado y probado.

### Clasificación explícita propuesta

Separar tres dimensiones; no comprimir todo en un booleano “es demo”:
- Origen de negocio: test / real / pendiente. Un servicio real programado, realizado o cancelado conserva origen real; estado operativo sigue siendo el del contrato actual.
- Retención: normal / auditoría protegida / identidad histórica. Una identidad histórica puede dejar de tener acceso sin perder sus referencias.
- Naturaleza: transacción / maestro compartible / catálogo estructural. Un cliente o vehículo puede ser legítimo y compartido; no hereda automáticamente QA por un servicio de prueba relacionado.

Diseño mínimo a evaluar y aprobar (no implementado): registro persistente de clasificación por entidad con identificador, origen, versión, motivo, actor, fecha y evidencia de aprobación; o columnas controladas en raíces más relaciones obligatorias en hijos. Elegir UNA representación canónica, no mantener etiquetas independientes inconsistentes. El registro no copia importes ni crea un segundo sistema financiero. Las referencias deben tener integridad verificable, no un JSON libre enviado por el navegador.

- Altas reales: declaración explícita autorizada y persistencia atómica con el servicio/ficha financiera/dependencias creadas. Llamada idempotente y resultado consultable; fallo o falta de clasificación -> pendiente, no real por defecto.
- Backfill: propietario confirma el baseline QA anterior y revisa toda diferencia desde el inventario. No inferir cambios posteriores por created_at/updated_at.
- Hijos operativos: mismo origen que su transacción raíz; asignaciones, pasajeros, ubicaciones, precios, cobros, recibibles, gastos relacionados, documentos e historiales se validan por relación. No propagar QA hacia padres compartidos ni a través de created_by/updated_by.
- Transacciones financieras con varios orígenes: rechazar mezcla test/real y moneda incompatible. Antes de clasificar una caja, recibible o liquidación, comprobar todos sus componentes y fuentes; no decidir por el último servicio.
- Pendientes: conservados, visibles para revisión y excluidos de totales certificados con aviso de cobertura incompleta. No mostrar cero si faltan clasificaciones; impedir nuevas operaciones sensibles contra esas filas.
- Reclasificar una transacción con efectos económicos exige revisión del conjunto y auditoría; no permitir cambiar origen desde un formulario ordinario ni para saltarse reservas o bloqueos.
- QA posterior al corte permanece QA; pruebas futuras en entorno aislado. Diciembre no se utiliza como sandbox de producción.

### Dependencias de un servicio real: protección transitiva

Conservar cliente y su persona/empresa/contactos, asignaciones y conductor/persona, vehículo/titular/documentación, ubicaciones/pasajeros/comentarios, precios y condiciones, historial/eventos/cierres, finanzas y componentes, cobros y sus aplicaciones, recibibles, movimientos/cuentas/remesas, gastos, liquidaciones y reservas/consumos de efectivo afectados.

Antes de retirar cualquier candidato QA, comprobar si un servicio real o pendiente lo referencia directa o indirectamente. Si es así, bloquear la retirada y revisar el maestro: no sustituir relaciones por nombres ficticios, ni eliminar un conductor real porque su cuenta de portal anterior fuese de prueba. Documentar asignaciones reales antes de retirar las tres cuentas QA. Sus registros de actor y los ocho conductores ligados a auditoría siguen protegidos.

El cierre de protección debe recalcularse al autorizar y dentro de la futura ejecución, no solo al preparar el plan. Un cambio de programación, precio o asignación no cambia el origen real ni pierde el servicio por haber sido creado en noviembre.

### Corte y fechas: reglas operativas

- Corte: 2026-12-01T00:00:00+01:00 = **2026-11-30T23:00:00Z**.
- Inicio 2027: 2027-01-01T00:00:00+01:00 = **2026-12-31T23:00:00Z**.
- Diciembre operativo: intervalo semiabierto [2026-11-30T23:00:00Z, 2026-12-31T23:00:00Z). Aplicarlo al tipo de evento informado, no a created_at como clasificador.
- Para ejercicios calendario aprobados, convertir límites locales de cada año con Europe/Madrid; no restar una hora fija para cualquier fecha ni usar zona horaria del navegador. Columnas DATE se comparan como fechas, sin convertirlas a UTC.

| Caso | Tratamiento |
|---|---|
| Alta 24/11 para 05/12, confirmada real | Conservar alta y dependencias; programación diciembre; creación noviembre |
| Alta noviembre modificada diciembre | Mismo ID y origen; guardar historia, no duplicar ingreso ni cambiar ejercicio por updated_at |
| Programación previa al corte, prestación posterior | Separar fecha programada de prestación/cierre real; clasificación por evidencia |
| Cobro enero por servicio diciembre | Obligación real de diciembre conserva vínculo; flujo de caja en enero; imputación contable/fiscal según criterio aprobado |
| Cobro real/anticipo noviembre para diciembre | Es real aunque anterior a apertura; conservar movimiento de noviembre y tratamiento del anticipo; no trasladarlo ni duplicarlo como ingreso de apertura |
| Gasto registrado enero con fecha económica diciembre | created_at, expense_date, factura y pago distintos; conservar fechas y obtener criterio de devengo, no backdatear creación |
| Liquidación diciembre pagada enero | Una obligación y sus componentes; pago enero y saldo arrastrado, no segunda liquidación por cambiar año |
| Fila QA con fecha diciembre/enero | Sigue QA; nunca se incorpora a resultados reales por fecha |
| Fila futura pendiente de confirmar | Protegida; no se elimina y no se certifica como operación real |

### Solución conceptual a la contaminación financiera

La vía preferida es **retención segregada de la cohorte QA en el mismo modelo existente**, no borrar contratos ni forzar reversiones imposibles:
1. Clasificar y conservar íntegra la cadena QA, incluidos 30 EUR aplicados, 170 EUR reservados, movimientos, recibibles e historiales. No liberar una applied ni simular annul_receivable_payment. Sus cifras siguen conciliadas en el ámbito QA y no desaparecen del libro histórico.
2. La separación debe operar en las consultas Y en cálculos, restricciones de elegibilidad, selección de fuentes, validación de saldos, generación de liquidaciones, cierres y asignaciones. Una vista que filtra QA mientras calculate_cash_account_balance o guard_cash_reversal mezclan ambos ámbitos NO resuelve el problema.
3. Cuentas de caja reales: usar cuentas dedicadas al ámbito real, sin fuentes QA; conservar las antiguas como históricas/no elegibles para nuevos cobros/remesas reales. Revisar unicidad y flujo de caja central 0051 antes de proponer otra central. No se ha demostrado que el contrato actual permita esa transición: es condición bloqueante a ensayar, no permiso para crear una segunda central ni cerrar la existente directamente.
4. Cuando sea imprescindible mantener una cuenta jurídica común, se requiere un modelo de ámbito/conciliación explícito que conserve el total histórico y demuestre la separación de prueba frente a efectivo real; no basta filtrar movimientos de la misma cuenta. No habilitar esa alternativa sin contrato revisado y conciliación demostrada.
5. El propietario confirma efectivo real por cuenta, responsable y moneda al corte, además de anticipos, deudas, gastos y obligaciones reales ya existentes. No presuponer cero ni copiar los 1405 EUR de prueba como apertura real.
6. Registrar la apertura real una sola vez por un contrato autorizado con evidencia, fecha, moneda y clave idempotente. Si hay actividad real previa, la apertura es el importe conciliado que falta para alcanzar el efectivo confirmado, sin duplicar cobros anticipados ya registrados. No editar opening_balance después de empezar movimientos ni inventar ingresos/reversiones compensatorios.
7. Obligaciones reales anteriores al corte se conservan con sus cobros/aplicaciones, no se vuelven a crear como “saldo inicial”. Importes QA no pasan a deuda real. Gastos/liquidaciones QA no pueden alimentar comisiones, fuentes de efectivo ni costes reales.
8. Criterio de aceptación: saldo real por cuenta/moneda igual al acta del propietario; suma de reservas/consumos reales coherente con fuentes reales; pendientes reales íntegros; cambios de datos QA no alteran ningún resultado real. La auditoría y el informe histórico QA conservan sus importes.

Esta propuesta evita necesitar la reversión de la aplicación ficticia de recibible o del efectivo aplicado para arrancar, SOLO si el aislamiento completo se implementa y prueba. Si un contrato sigue cruzando ámbitos o no permite retirar la caja QA de elegibilidad, continúa BLOQUEADO. Resolver la reversión histórica sigue siendo trabajo futuro separado; no se declara resuelta por esconderla.

### Ejercicios 2026 y 2027: una historia continua

El ejercicio solicitado se modela como dimensión de presentación y criterio aprobado, no como copia anual de tablas ni reinicio de secuencias/cuentas. La fecha de apertura operativa y el ejercicio fiscal son conceptos distintos.

| Magnitud | Fecha/fuente disponible | Alcance y carencia |
|---|---|---|
| Programación/servicios realizados | scheduled_start_at, cierres e historial | Planificación frente a prestación real, separadas |
| Cobros | service_payments.paid_at y estado | Tesorería; no equivale automáticamente a ingreso fiscal |
| Facturación | No se acreditó contrato de factura fiscal | external_reference o documento de gasto no sustituyen fecha/identidad de factura |
| Gastos | expense_date, estado y componentes | Fecha de gasto disponible; imputación fiscal y justificante necesitan criterio |
| Pagos de gastos/reembolsos | paid_at/reimbursed_at y estado | Flujo de caja separado del reconocimiento del gasto |
| Liquidaciones | period_start/end, generated_at, componentes y pagos | Periodo, obligación y pago no intercambiables; posible cruce anual |
| Saldos/pendientes | Movimientos, aplicaciones y obligaciones | Saldo “a fecha” y arrastre, no suma solo de movimientos del año |

Proponer selector de ejercicio con criterio y moneda siempre visibles; conservar filtro personalizado e impedir sumar años sin identificarlos. Mostrar 2026 y 2027 por separado y permitir comparación posterior con la misma metodología. Un periodo que cruza años se desglosa por ejercicio y tipo de evento.

Ejemplo: servicio real diciembre por 100, cobrado 40 en diciembre y 60 en enero. Una sola operación/obligación; cobros 40 en 2026 y 60 en 2027; pendiente al 31/12 de 60; enero cancela ese pendiente. Reconocer el ingreso económico según política aprobada, sin sumar otra vez los 60 como nuevo servicio. No asumir estos números ni impuestos para producción.

El 01/01 no poner caja o recibibles a cero. Arrastrar saldos reales de cierre con sus IDs/aplicaciones y sin contabilizar de nuevo como entrada el saldo inicial del año. Un informe “saldo al 31/12” requiere reconstrucción temporal de movimientos y aplicaciones; las columnas pending_amount actuales no prueban un saldo histórico. Cualquier cambio retrospectivo o anulación debe conservar fecha efectiva y trazabilidad.

Con gestoría confirmar antes de informes fiscales oficiales: entidad y jurisdicción aplicable, ejercicio fiscal real (no se deduce de Europe/Madrid), régimen tributario, devengo/reconocimiento, anticipos, impuestos aplicables y exigibilidad, facturación y rectificaciones, justificantes, gastos deducibles, tratamiento de colaboradores/liquidaciones, moneda/tipos de cambio, cierre y ajustes de años anteriores. Si aplica el PGC español, su principio de devengo distingue imputación económica y cobro/pago; esta referencia no determina por sí sola impuestos ni régimen de ELARA.
Fuente: https://www.boe.es/buscar/pdf/2007/BOE-A-2007-19884-consolidado.pdf

Finanzas y Gestoría futuros podrán consumir IDs, hechos, fechas, documentos y criterios versionados comunes con autorización propia. No se implementan ahora contabilidad fiscal, declaraciones ni esos módulos.

### Adaptaciones mínimas a diseñar y autorizar

Sin crear migraciones ni editar código en esta intervención:
- Contrato aditivo de clasificación y alta real atómica/idempotente; mantener las firmas existentes para compatibilidad, pero cerrar la posibilidad de que escritores antiguos creen transacciones operativas sin clasificación/validación. No basta añadir una nueva RPC si las rutas anteriores la eluden.
- Controles en servidor para todos los escritores relevantes: creación/edición/asignación/cierre de servicios, precios y cobros, recibibles, gastos/pagos, liquidaciones, caja/remesas/consumos y altas de maestros. Revalidar origen y versiones tras bloqueos y ante sesiones/cambios concurrentes; no permitir cruzar QA/real ni escalada mediante el selector.
- Lecturas de alcance real por vistas/RPC verificadas; revisar SELECT directo bajo RLS y funciones SECURITY DEFINER para que el alcance sea coherente. Acceso histórico QA separado y autorizado, sin romper FKs ni volver invisibles dependencias para los guardas. No convertir origen en un permiso nuevo.
- Dashboard/Servicios: agenda, indicadores, selección, historial y fichas por origen; conservar reservas reales previas.
- Clientes/Conductores/Vehículos: maestros reales habilitados y protección de compartidos; referencias históricas accesibles solo donde corresponda. El origen de un servicio no decide si un maestro es ficticio.
- Caja/recibibles/gastos/liquidaciones: contexto financiero real obligatorio en lecturas y cálculos, reservas/compensaciones y generación. Prioridad de implementación sobre la presentación de gráficos.
- Reportes: origen real en servidor, rangos Madrid y ejercicio/criterio/moneda explícitos; saldo a fecha y enlace entre obligación y cobro/pago. No generar informes fiscales oficiales sin contratos/fuentes requeridos.
- Portales: misma segregación y autorizaciones que administración; revisar exclusión QA heredada y selección de fuentes sin reactivar legacy.
- Auditoría/identidades/catálogos: preservación y trazabilidad de clasificación; ninguna activación incidental de 0057.

Archivos a revisar en una implementación futura: migración nueva todavía no creada; fuentes SQL de los escritores y vistas existentes como referencia, sin editar migraciones instaladas; src/js/operational-data.js, reports.js y controladores operativos de servicios/clientes/conductores/vehículos/caja/recibibles/gastos/liquidaciones y portales según sus rutas reales. No prometer que modificar únicamente esos dos JS basta.

### Respaldo, ensayo y condiciones del corte

El procedimiento de respaldo y restauración anterior sigue siendo requisito. Añadir:
- Respaldo previo consistente y otro corte final que incluya todas las altas reales de noviembre y su clasificación; no restaurar la foto del 21/11 encima de reservas posteriores.
- Cubrir public/elara_private/auth/storage/supabase_migrations, estructura/relaciones/ACL/RLS, secuencias, manifiesto de clasificación y configuración externa recuperable. Cifrado y custodia segura, sin PII o secretos en Git.
- Storage requiere bytes separados de sus metadatos si aparecen objetos. Verificar disponibilidad real de backup/PITR; no se da por contratada.
- Restaurar copia aislada sin correos, webhooks, credenciales reutilizadas ni conexiones a producción. Probar integridad, protección de Erick/Roner, retirada de los tres accesos QA en la copia y recuperación total.
- Ensayar cruces noviembre/diciembre y diciembre/enero, anticipos, servicios cancelados reales, fechas QA futuras, datos ambiguos, maestros compartidos, apertura no cero, monedas, pagos parciales, reservas/efectivo aplicado QA y operaciones concurrentes/idempotentes. Demostrar que cambiar QA no cambia saldos ni resultados reales.
- Comprobar restauración sin pérdida de reservas reales registradas entre backup y corte: mantener ventana controlada o capturar/reconciliar el delta. Tras actividad real nueva, un rollback de datos a una instantánea antigua no es aceptable sin preservarla; no restaurar automáticamente.
- Criterios del pase: ninguna fila ambigua afectando la actividad real; grafo real íntegro; cero contribución QA; importes reales conciliados; obligaciones entre años sin duplicación; firma del propietario sobre apertura; validación autenticada y autorización específica.
Referencia de alcance de backups: https://supabase.com/docs/guides/platform/backups

No se ha obtenido ni restaurado un backup real en este trabajo. No hay scripts ni automatización programada para medianoche.

### Secuencia y responsabilidades hasta diciembre

1. **Inmediato, antes de nuevas reservas:** propietario confirma compromisos y maestros reales; congelar limpieza; establecer registro protegido de cada ID y regla de conservar pendientes. Si ese control manual no puede mantenerse, esperar a la alta clasificada en servidor. No usar informes actuales como certificación del saldo real.
2. **Antes de cobros/gastos reales o de operativa compartida normal:** aprobar e implementar por intervención separada clasificación persistente, propagación/guardas y separación financiera; obtener respaldo y prueba de recuperación; habilitar cuenta real y apertura trazable si corresponde.
3. **Hasta 30/11:** clasificar baseline y deltas; preparar cambios mínimos de lecturas/contratos, ensayar sobre copia y aprobar resultados. Confirmar política de ejercicios con gestoría y saldos/obligaciones con propietario; preparar retirada QA por 0051 y bloqueo Auth si se autoriza. Conservar intactos Erick/Roner y sus permisos/sesiones.
4. **Preflight del corte:** inventario fresco, backup verificable que incluya reservas, hashes de artefactos, dependencias y saldos firmados; ventana de cambios coordinada. Ante condición no cumplida, mantener protección y posponer apertura financiera, sin limpieza parcial improvisada.
5. **Ejecución futura solo autorizada:** desplegar componentes revisados, clasificar/segregar con comprobaciones transaccionales compatibles y aplicar apertura real documentada; retirar accesos QA según alcance autorizado; no activar funciones 0057 ajenas.
6. **Validación publicada:** agenda de diciembre conserva todos los servicios y medios reales; caja/recibibles/gastos/liquidaciones e informes coinciden con acta, sin QA ni cifras incompletas presentadas como cero; propietario verifica autenticación/roles y continuidad de reservas.
7. **Diciembre:** actividad exclusivamente real; pruebas en aislado. Revisiones diarias de agenda/realizados/cancelados, asignaciones y errores; conciliación de cobros/pendientes/caja por moneda y responsable; seguimiento de gastos y liquidaciones, integridad de enlaces, respuestas inciertas y permisos. Revisión semanal con propietario de incidencias, productividad con cobertura explícita y tiempos de navegación observados, sin mejoras fuera de alcance.
8. **Cierre diciembre/inicio enero:** conciliar pendientes y saldos a fecha, mantener aplicaciones y documentos originales, abrir filtros de 2027 sin reset físico ni duplicación. Informe comparativo solo con metodología aprobada; ajustes de cierre sujetos a gestoría.

### Decisiones pendientes y alcance de esta intervención

Pendientes: confirmar compromisos reales externos y sus maestros; aprobar mecanismo permanente de clasificación/alta; resolver elegibilidad y cuenta central real sin mezclar fuentes; confirmar importes de apertura y tratamiento de anticipos previos; criterio contable/fiscal y documentos que faltan; cobertura y ensayo de backup; autorizar implementación, publicación y transición por separado.

La segregación propuesta es diseño nuevo pendiente, no capacidad disponible hoy. No se pueden certificar ya saldos/informes limpios ni prometer que un filtro de diciembre lo resuelve. El plan permite proteger desde ahora los compromisos sin autorizarnos a ejecutar cambios. Solo se actualizó esta documentación; no hubo migraciones, frontend, escrituras remotas, movimientos, cuentas, roles, sesiones, commits ni despliegues.

## Anexo: claves foráneas observadas

### Implementación local posterior — 0058

Separación persistente y delegación común de lecturas implementadas en 0058, **sin instalación remota**. Detalle, RPC, fuentes afectadas, límites de apertura y secuencia de respaldo/ensayo/aplicación en [0058-operation-scope-local.md](0058-operation-scope-local.md). Los registros existentes quedan pendientes de revisión, las altas se clasifican atómicamente después de activar y se preservan historia/identidades/0057.

Validación local final: 835 pruebas globales correctas, 56 comprobaciones PostgreSQL nativas correctas, incluidas 30 EUR aplicadas y 170 EUR reservadas QA y cobro entre ejercicios. Reportes validado en cinco anchos sin desbordamiento. Manifiesto y git diff --check correctos. Artefacto publicado anterior conservado.

Dictamen actualizado: **implementación local validada; aplicación remota todavía BLOQUEADA** hasta respaldar/restaurar la copia, aprobar todas las clasificaciones y saldos reales, retirar acceso QA con autorización específica, verificar dependencias remotas y autorizar los componentes concretos. No se registran servicios reales mientras tanto. No hubo escrituras remotas, revocaciones, movimientos, migraciones remotas ni publicaciones.

- app_sessions: FOREIGN KEY (app_user_id, auth_user_id) REFERENCES app_users(id, auth_user_id) ON DELETE RESTRICT
- suppliers: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- suppliers: FOREIGN KEY (inactive_by) REFERENCES app_users(id) ON DELETE RESTRICT
- app_users: FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE RESTRICT
- app_users: FOREIGN KEY (person_id) REFERENCES persons(id) ON DELETE RESTRICT
- user_roles: FOREIGN KEY (user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- user_roles: FOREIGN KEY (role_key) REFERENCES roles(key) ON UPDATE CASCADE ON DELETE RESTRICT
- user_roles: FOREIGN KEY (assigned_by) REFERENCES app_users(id) ON DELETE RESTRICT
- user_roles: FOREIGN KEY (revoked_by) REFERENCES app_users(id) ON DELETE RESTRICT
- app_sessions: FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE RESTRICT
- app_sessions: FOREIGN KEY (app_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- companies: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- companies: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- companies: FOREIGN KEY (inactive_by) REFERENCES app_users(id) ON DELETE RESTRICT
- customers: FOREIGN KEY (person_id) REFERENCES persons(id) ON DELETE RESTRICT
- customers: FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT
- customers: FOREIGN KEY (blocked_by) REFERENCES app_users(id) ON DELETE RESTRICT
- customers: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- customers: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- customers: FOREIGN KEY (inactive_by) REFERENCES app_users(id) ON DELETE RESTRICT
- company_contacts: FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT
- company_contacts: FOREIGN KEY (person_id) REFERENCES persons(id) ON DELETE RESTRICT
- company_contacts: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- company_contacts: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- company_contacts: FOREIGN KEY (inactive_by) REFERENCES app_users(id) ON DELETE RESTRICT
- suppliers: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- drivers: FOREIGN KEY (person_id) REFERENCES persons(id) ON DELETE RESTRICT
- drivers: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- drivers: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- drivers: FOREIGN KEY (status_changed_by) REFERENCES app_users(id) ON DELETE RESTRICT
- user_driver_links: FOREIGN KEY (user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- user_driver_links: FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- user_driver_links: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- user_driver_links: FOREIGN KEY (ended_by) REFERENCES app_users(id) ON DELETE RESTRICT
- suppliers: FOREIGN KEY (person_id) REFERENCES persons(id) ON DELETE RESTRICT
- suppliers: FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT
- vehicle_external_owners: FOREIGN KEY (person_id) REFERENCES persons(id) ON DELETE RESTRICT
- vehicle_external_owners: FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT
- vehicle_external_owners: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- vehicle_external_owners: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- vehicle_external_owners: FOREIGN KEY (inactive_by) REFERENCES app_users(id) ON DELETE RESTRICT
- vehicles: FOREIGN KEY (external_owner_id) REFERENCES vehicle_external_owners(id) ON DELETE RESTRICT
- vehicles: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- vehicles: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- vehicles: FOREIGN KEY (inactive_by) REFERENCES app_users(id) ON DELETE RESTRICT
- vehicle_document_types: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- vehicle_document_types: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- driver_vehicle_assignments: FOREIGN KEY (ended_by) REFERENCES app_users(id) ON DELETE RESTRICT
- vehicle_documents: FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE RESTRICT
- vehicle_documents: FOREIGN KEY (document_type_key) REFERENCES vehicle_document_types(key) ON UPDATE CASCADE ON DELETE RESTRICT
- vehicle_documents: FOREIGN KEY (validated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- vehicle_documents: FOREIGN KEY (replaced_by_document_id) REFERENCES vehicle_documents(id) ON DELETE RESTRICT
- vehicle_documents: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- vehicle_documents: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- vehicle_technical_incidents: FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE RESTRICT
- vehicle_technical_incidents: FOREIGN KEY (reason_key) REFERENCES vehicle_status_reasons(key) ON UPDATE CASCADE ON DELETE RESTRICT
- vehicle_technical_incidents: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- vehicle_technical_incidents: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- vehicle_technical_incidents: FOREIGN KEY (closed_by) REFERENCES app_users(id) ON DELETE RESTRICT
- driver_vehicle_assignments: FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- driver_vehicle_assignments: FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE RESTRICT
- driver_vehicle_assignments: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- vehicle_odometer_readings: FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE RESTRICT
- vehicle_odometer_readings: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- vehicle_odometer_readings: FOREIGN KEY (recorded_by) REFERENCES app_users(id) ON DELETE RESTRICT
- vehicle_maintenance_records: FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE RESTRICT
- vehicle_maintenance_records: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- vehicle_maintenance_records: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- vehicle_maintenance_records: FOREIGN KEY (completed_by) REFERENCES app_users(id) ON DELETE RESTRICT
- services: FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT
- services: FOREIGN KEY (requested_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- services: FOREIGN KEY (cancelled_by) REFERENCES app_users(id) ON DELETE RESTRICT
- services: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- services: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- services: FOREIGN KEY (deleted_by) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_remittances: FOREIGN KEY (source_cash_account_id) REFERENCES cash_accounts(id) ON DELETE RESTRICT
- service_locations: FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
- service_locations: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- service_locations: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- service_passengers: FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
- service_passengers: FOREIGN KEY (person_id) REFERENCES persons(id) ON DELETE RESTRICT
- service_passengers: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- service_passengers: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_remittances: FOREIGN KEY (destination_cash_account_id) REFERENCES cash_accounts(id) ON DELETE RESTRICT
- cash_remittances: FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- service_assignments: FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
- service_assignments: FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- service_assignments: FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE RESTRICT
- service_assignments: FOREIGN KEY (driver_vehicle_assignment_id) REFERENCES driver_vehicle_assignments(id) ON DELETE RESTRICT
- service_assignments: FOREIGN KEY (accepted_by_driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- service_assignments: FOREIGN KEY (rejected_by_driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- service_assignments: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- service_assignments: FOREIGN KEY (ended_by) REFERENCES app_users(id) ON DELETE RESTRICT
- service_driver_progress: FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
- service_driver_progress: FOREIGN KEY (assignment_id) REFERENCES service_assignments(id) ON DELETE RESTRICT
- service_driver_progress: FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- service_driver_progress: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_remittances: FOREIGN KEY (prepared_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_remittances: FOREIGN KEY (submitted_by_driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- service_closures: FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
- service_closures: FOREIGN KEY (assignment_id) REFERENCES service_assignments(id) ON DELETE RESTRICT
- service_closures: FOREIGN KEY (closed_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- service_closures: FOREIGN KEY (closed_by_driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- service_closures: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- service_cancellations: FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
- service_cancellations: FOREIGN KEY (cancelled_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- service_cancellations: FOREIGN KEY (cancelled_by_driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- service_cancellations: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- service_status_history: FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
- service_status_history: FOREIGN KEY (changed_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- service_status_history: FOREIGN KEY (changed_by_driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- service_status_history: FOREIGN KEY (assignment_id) REFERENCES service_assignments(id) ON DELETE RESTRICT
- service_events: FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
- service_events: FOREIGN KEY (actor_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- service_events: FOREIGN KEY (actor_driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- service_events: FOREIGN KEY (assignment_id) REFERENCES service_assignments(id) ON DELETE RESTRICT
- service_events: FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE RESTRICT
- service_snapshots: FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
- service_snapshots: FOREIGN KEY (assignment_id) REFERENCES service_assignments(id) ON DELETE RESTRICT
- service_snapshots: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- service_financials: FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
- service_financials: FOREIGN KEY (finalized_by) REFERENCES app_users(id) ON DELETE RESTRICT
- service_financials: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- service_financials: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- service_price_components: FOREIGN KEY (service_financial_id) REFERENCES service_financials(id) ON DELETE RESTRICT
- service_price_components: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- service_price_components: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_remittances: FOREIGN KEY (received_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- service_payments: FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
- service_payments: FOREIGN KEY (service_financial_id) REFERENCES service_financials(id) ON DELETE RESTRICT
- service_payments: FOREIGN KEY (cancelled_by) REFERENCES app_users(id) ON DELETE RESTRICT
- service_payments: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- service_payments: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- service_payment_allocations: FOREIGN KEY (payment_id) REFERENCES service_payments(id) ON DELETE RESTRICT
- service_payment_allocations: FOREIGN KEY (service_financial_id) REFERENCES service_financials(id) ON DELETE RESTRICT
- service_payment_allocations: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- service_financial_status_history: FOREIGN KEY (service_financial_id) REFERENCES service_financials(id) ON DELETE RESTRICT
- service_financial_status_history: FOREIGN KEY (changed_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- service_financial_status_history: FOREIGN KEY (payment_id) REFERENCES service_payments(id) ON DELETE RESTRICT
- cash_remittances: FOREIGN KEY (verified_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_accounts: FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- cash_accounts: FOREIGN KEY (responsible_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_accounts: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_accounts: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_accounts: FOREIGN KEY (closed_by) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_remittances: FOREIGN KEY (cancelled_by) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_remittances: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_remittances: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_movements: FOREIGN KEY (cash_account_id) REFERENCES cash_accounts(id) ON DELETE RESTRICT
- cash_counts: FOREIGN KEY (cash_account_id) REFERENCES cash_accounts(id) ON DELETE RESTRICT
- cash_counts: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_counts: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_counts: FOREIGN KEY (counted_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_counts: FOREIGN KEY (verified_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_counts: FOREIGN KEY (cancelled_by) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_movements: FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
- cash_movements: FOREIGN KEY (service_payment_id) REFERENCES service_payments(id) ON DELETE RESTRICT
- cash_movements: FOREIGN KEY (remittance_id) REFERENCES cash_remittances(id) ON DELETE RESTRICT
- cash_movements: FOREIGN KEY (cash_count_id) REFERENCES cash_counts(id) ON DELETE RESTRICT
- cash_movements: FOREIGN KEY (original_movement_id) REFERENCES cash_movements(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED
- cash_movements: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_movements: FOREIGN KEY (actor_driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- cash_remittance_items: FOREIGN KEY (remittance_id) REFERENCES cash_remittances(id) ON DELETE RESTRICT
- cash_remittance_items: FOREIGN KEY (cash_movement_id) REFERENCES cash_movements(id) ON DELETE RESTRICT
- cash_remittance_items: FOREIGN KEY (service_payment_id) REFERENCES service_payments(id) ON DELETE RESTRICT
- cash_remittance_items: FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
- cash_remittance_items: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_count_items: FOREIGN KEY (cash_count_id) REFERENCES cash_counts(id) ON DELETE RESTRICT
- cash_count_items: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- receivable_status_history: FOREIGN KEY (changed_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_discrepancies: FOREIGN KEY (cash_account_id) REFERENCES cash_accounts(id) ON DELETE RESTRICT
- cash_discrepancies: FOREIGN KEY (cash_count_id) REFERENCES cash_counts(id) ON DELETE RESTRICT
- cash_discrepancies: FOREIGN KEY (remittance_id) REFERENCES cash_remittances(id) ON DELETE RESTRICT
- cash_discrepancies: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_discrepancies: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_discrepancies: FOREIGN KEY (resolved_by) REFERENCES app_users(id) ON DELETE RESTRICT
- cash_discrepancies: FOREIGN KEY (cancelled_by) REFERENCES app_users(id) ON DELETE RESTRICT
- receivable_status_history: FOREIGN KEY (payment_id) REFERENCES service_payments(id) ON DELETE RESTRICT
- receivables: FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
- receivables: FOREIGN KEY (service_financial_id) REFERENCES service_financials(id) ON DELETE RESTRICT
- receivables: FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT
- receivables: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- receivables: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- receivables: FOREIGN KEY (closed_by) REFERENCES app_users(id) ON DELETE RESTRICT
- receivables: FOREIGN KEY (cancelled_by) REFERENCES app_users(id) ON DELETE RESTRICT
- receivables: FOREIGN KEY (written_off_by) REFERENCES app_users(id) ON DELETE RESTRICT
- receivable_status_history: FOREIGN KEY (receivable_id) REFERENCES receivables(id) ON DELETE RESTRICT
- receivable_collection_attempts: FOREIGN KEY (receivable_id) REFERENCES receivables(id) ON DELETE RESTRICT
- receivable_collection_attempts: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- receivable_notes: FOREIGN KEY (receivable_id) REFERENCES receivables(id) ON DELETE RESTRICT
- receivable_notes: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- expenses: FOREIGN KEY (cancelled_by) REFERENCES app_users(id) ON DELETE RESTRICT
- receivable_allocations: FOREIGN KEY (receivable_id) REFERENCES receivables(id) ON DELETE RESTRICT
- receivable_allocations: FOREIGN KEY (payment_id) REFERENCES service_payments(id) ON DELETE RESTRICT
- receivable_allocations: FOREIGN KEY (service_payment_allocation_id) REFERENCES service_payment_allocations(id) ON DELETE RESTRICT
- receivable_allocations: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- expense_categories: FOREIGN KEY (parent_category_id) REFERENCES expense_categories(id) ON DELETE RESTRICT
- expense_categories: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- expense_categories: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- expenses: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- expenses: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- expenses: FOREIGN KEY (category_id) REFERENCES expense_categories(id) ON DELETE RESTRICT
- expenses: FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE RESTRICT
- expenses: FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
- expenses: FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE RESTRICT
- expenses: FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- expenses: FOREIGN KEY (advanced_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- expenses: FOREIGN KEY (advanced_by_driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- expenses: FOREIGN KEY (approved_by) REFERENCES app_users(id) ON DELETE RESTRICT
- expenses: FOREIGN KEY (rejected_by) REFERENCES app_users(id) ON DELETE RESTRICT
- expense_allocations: FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE RESTRICT
- expense_allocations: FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
- expense_allocations: FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE RESTRICT
- expense_allocations: FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- expense_allocations: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- expense_status_history: FOREIGN KEY (changed_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- expense_status_history: FOREIGN KEY (payment_id) REFERENCES expense_payments(id) ON DELETE RESTRICT
- expense_payments: FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE RESTRICT
- expense_payments: FOREIGN KEY (cash_account_id) REFERENCES cash_accounts(id) ON DELETE RESTRICT
- expense_payments: FOREIGN KEY (cancelled_by) REFERENCES app_users(id) ON DELETE RESTRICT
- expense_payments: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- expense_payments: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- expense_status_history: FOREIGN KEY (reimbursement_id) REFERENCES expense_reimbursements(id) ON DELETE RESTRICT
- expense_reimbursements: FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE RESTRICT
- expense_reimbursements: FOREIGN KEY (reimbursed_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- expense_reimbursements: FOREIGN KEY (reimbursed_driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- expense_reimbursements: FOREIGN KEY (cash_account_id) REFERENCES cash_accounts(id) ON DELETE RESTRICT
- expense_reimbursements: FOREIGN KEY (cancelled_by) REFERENCES app_users(id) ON DELETE RESTRICT
- expense_reimbursements: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- expense_reimbursements: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- settlement_rules: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- incidents: FOREIGN KEY (receivable_id) REFERENCES receivables(id) ON DELETE RESTRICT
- expense_documents: FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE RESTRICT
- expense_documents: FOREIGN KEY (replaced_by_document_id) REFERENCES expense_documents(id) ON DELETE RESTRICT
- expense_documents: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- expense_documents: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- expense_status_history: FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE RESTRICT
- settlement_rules: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- settlement_items: FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE RESTRICT
- settlement_items: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- incidents: FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE RESTRICT
- settlements: FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- settlements: FOREIGN KEY (settlement_rule_id) REFERENCES settlement_rules(id) ON DELETE RESTRICT
- settlements: FOREIGN KEY (approved_by) REFERENCES app_users(id) ON DELETE RESTRICT
- settlements: FOREIGN KEY (rejected_by) REFERENCES app_users(id) ON DELETE RESTRICT
- settlements: FOREIGN KEY (cancelled_by) REFERENCES app_users(id) ON DELETE RESTRICT
- settlements: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- settlements: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- settlement_payments: FOREIGN KEY (cancelled_by) REFERENCES app_users(id) ON DELETE RESTRICT
- settlement_payments: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- settlement_payments: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- settlement_items: FOREIGN KEY (settlement_id) REFERENCES settlements(id) ON DELETE RESTRICT
- settlement_items: FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
- settlement_items: FOREIGN KEY (service_assignment_id) REFERENCES service_assignments(id) ON DELETE RESTRICT
- settlement_items: FOREIGN KEY (service_financial_id) REFERENCES service_financials(id) ON DELETE RESTRICT
- settlement_payments: FOREIGN KEY (settlement_id) REFERENCES settlements(id) ON DELETE RESTRICT
- settlement_payments: FOREIGN KEY (cash_account_id) REFERENCES cash_accounts(id) ON DELETE RESTRICT
- settlement_status_history: FOREIGN KEY (settlement_id) REFERENCES settlements(id) ON DELETE RESTRICT
- settlement_status_history: FOREIGN KEY (changed_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- settlement_status_history: FOREIGN KEY (payment_id) REFERENCES settlement_payments(id) ON DELETE RESTRICT
- incidents: FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE RESTRICT
- incidents: FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT
- incidents: FOREIGN KEY (app_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- incident_categories: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- incident_categories: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- incidents: FOREIGN KEY (service_payment_id) REFERENCES service_payments(id) ON DELETE RESTRICT
- incidents: FOREIGN KEY (cash_movement_id) REFERENCES cash_movements(id) ON DELETE RESTRICT
- incidents: FOREIGN KEY (category_id) REFERENCES incident_categories(id) ON DELETE RESTRICT
- incidents: FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
- incidents: FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- incidents: FOREIGN KEY (settlement_id) REFERENCES settlements(id) ON DELETE RESTRICT
- incidents: FOREIGN KEY (reported_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- incidents: FOREIGN KEY (reported_by_driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- incidents: FOREIGN KEY (assigned_to_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- incidents: FOREIGN KEY (acknowledged_by) REFERENCES app_users(id) ON DELETE RESTRICT
- incidents: FOREIGN KEY (resolved_by) REFERENCES app_users(id) ON DELETE RESTRICT
- incidents: FOREIGN KEY (cancelled_by) REFERENCES app_users(id) ON DELETE RESTRICT
- incidents: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- incidents: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- incident_events: FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE RESTRICT
- incident_events: FOREIGN KEY (actor_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- incident_events: FOREIGN KEY (actor_driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- incident_comments: FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE RESTRICT
- incident_comments: FOREIGN KEY (author_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- incident_comments: FOREIGN KEY (author_driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- app_settings: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- app_settings: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- app_setting_history: FOREIGN KEY (app_setting_id) REFERENCES app_settings(id) ON DELETE RESTRICT
- app_setting_history: FOREIGN KEY (changed_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- configurable_catalogs: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- configurable_catalogs: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- configurable_catalog_items: FOREIGN KEY (catalog_id) REFERENCES configurable_catalogs(id) ON DELETE RESTRICT
- configurable_catalog_items: FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE RESTRICT
- configurable_catalog_items: FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE RESTRICT
- audit_logs: FOREIGN KEY (actor_auth_user_id) REFERENCES auth.users(id) ON DELETE RESTRICT
- audit_logs: FOREIGN KEY (actor_app_user_id) REFERENCES app_users(id) ON DELETE RESTRICT
- audit_logs: FOREIGN KEY (actor_driver_id) REFERENCES drivers(id) ON DELETE RESTRICT
- driver_cash_source_allocations: FOREIGN KEY (cash_movement_id) REFERENCES cash_movements(id)
- driver_cash_source_allocations: FOREIGN KEY (driver_id) REFERENCES drivers(id)
- driver_cash_source_allocations: FOREIGN KEY (cash_account_id) REFERENCES cash_accounts(id)
- driver_cash_source_allocations: FOREIGN KEY (remittance_id) REFERENCES cash_remittances(id)
- driver_cash_source_allocations: FOREIGN KEY (settlement_id) REFERENCES settlements(id)
- driver_cash_source_allocations: FOREIGN KEY (created_by) REFERENCES app_users(id)
- driver_cash_source_allocations: FOREIGN KEY (updated_by) REFERENCES app_users(id)
- elara_private.driver_cash_source_usage: FOREIGN KEY (cash_movement_id) REFERENCES cash_movements(id)
- elara_private.user_driver_access_attempts: FOREIGN KEY (driver_id) REFERENCES drivers(id)
- driver_settlement_overrides: FOREIGN KEY (driver_id) REFERENCES drivers(id)
- driver_settlement_overrides: FOREIGN KEY (created_by) REFERENCES app_users(id)
- settlement_items: FOREIGN KEY (settlement_override_id) REFERENCES driver_settlement_overrides(id)
- elara_private.user_admin_requests: FOREIGN KEY (actor) REFERENCES app_users(id)
- elara_private.user_suspended_driver_links: FOREIGN KEY (user_id) REFERENCES app_users(id)
- elara_private.user_suspended_driver_links: FOREIGN KEY (driver_id) REFERENCES drivers(id)
- elara_private.user_suspended_driver_links: FOREIGN KEY (closed_link_id) REFERENCES user_driver_links(id)

## Actualización del respaldo — 22 de noviembre de 2026

El propietario confirma **0,00 EUR de apertura real para todas las cajas**, sin fondos a trasladar. Los saldos QA históricos se conservan en la copia y no se trasladan a la apertura real.

Respaldo PostgreSQL consistente obtenido, cifrado fuera de Git y restaurado en aislamiento sin red: **116/116 tablas y 1.019 restricciones coincidentes**, además de permisos, RLS, rutinas e identidades protegidas. El corte actual contiene **380 auditorías**. Evidencias, importes y limitaciones en [0058-backup-validation.md](0058-backup-validation.md). No se ejecutaron limpieza, reclasificación, instalación de 0058 ni cambios remotos.
