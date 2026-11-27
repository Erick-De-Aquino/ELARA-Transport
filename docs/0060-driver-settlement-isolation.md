# 0060 — Aislamiento de liquidaciones del Portal del Conductor

Preparación local: 27/11/2026. No instalada ni publicada durante esta intervención.

## Corrección

`supabase/migrations/0060_driver_settlement_isolation.sql` sustituye exclusivamente
`public.v_driver_settlement_summary`. Se generó el archivo mediante el CLI y se renombró
a la numeración `0060` del repositorio.

- `security_invoker=true`: SELECT y RLS se evalúan con los privilegios del invocador.
- Fuente principal `elara_scoped.settlements`, que aplica la clasificación de 0058.
- Predicado explícito `settlement.driver_id = public.rls_current_driver_id()`.
- Pagos relacionados siguen leyendo `elara_scoped.settlement_payments`.
- Sin conductor autorizado, el identificador es NULL y la vista devuelve cero filas.
- Columnas, tipos, propietario y ACL conservados mediante CREATE OR REPLACE.
- No se añaden grants, funciones, políticas, roles ni escrituras de datos financieros.

Los permisos SELECT sobre las dos tablas y vistas scoped y el uso del esquema ya existen
desde 0014/0058. La migración exige los SELECT y RLS existentes; no intenta repararlos
con permisos adicionales. Se verifican con el rol authenticated en las pruebas nativas.
La recomendación oficial de Supabase para vistas sujetas a RLS es security_invoker:
https://supabase.com/docs/guides/database/postgres/row-level-security#views

`src/js/driver.js` añade `.eq('driver_id', driverId)` y comprueba también la identidad
de cada fila recibida. La caché se vincula a usuario, identidad Auth, sesión de aplicación,
contexto y conductor. Una respuesta o error tardíos no sustituyen una petición posterior.
El cambio de sesión invalida la petición, cierra el detalle y limpia el contenido visible.
Resumen, listado y detalle utilizan la misma colección aislada. En modo Supabase no hay
fallback a liquidaciones legacy cuando falta el contexto Conductor. El filtro del cliente
no pretende clasificar QA ni sustituir la seguridad del servidor.

## Evidencias locales

El fixture reproduce primero la exposición con la vista anterior, usando authenticated,
y después aplica 0060. Reutiliza los contratos completos hasta 0059: dos propietarios
sintéticos con roles administrativos y Conductor, servicios ejecutados, cierre financiero
y generación de liquidaciones versión 2. No utiliza cuentas ni conexiones de producción.

- Dos conductores REAL, liquidaciones diferentes, QA histórico y QA del mismo conductor.
- Acceso directo a la vista, suma, listado y búsqueda de detalle por UUID propio/ajeno.
- Contextos Administrativo/Conductor, sesión vencida/inexistente y vínculo inactivo.
- Conservación de columnas, propietario, ACL, todas las políticas RLS y ACL de funciones.
- Comparación íntegra de liquidaciones, componentes, pagos, caja, cobros, cuentas por
  cobrar, auditoría, roles y vínculos antes/después de instalar: sin cambios.
- Frontend: filtro de consulta y filas, respuestas tardías tras cambio de contexto,
  sesión, conductor o logout, errores tardíos, petición posterior y reutilización de carga.

Pruebas específicas: 11/11. PostgreSQL nativo aislado: 4/4 escenarios, cero conexiones
a producción. Los fixtures respetan las restricciones financieras; no desactivan RLS,
triggers ni constraints. La base aleatoria nativa se retira al terminar.

Regresiones seleccionadas: 107/107 correctas (incluyen las 11 específicas). Cubren Portal,
0054, 0059/0051, precios y cierre 0050, caja/CxC, liquidaciones administrativas y
separación 0058 con continuidad 2026/2027. No se repitió la auditoría global completa.
`git diff --check` correcto. No se modificaron las migraciones anteriores ni las
correcciones visuales locales pendientes. Sin dependencias nuevas.

SHA-256 del SQL validado:
`b11a5a2ed4bcc837ecbe8cbf059ca60e08d331f8671c2d4f2b2a4bb9c607a190`.

## Instalación futura, solo tras autorización

1. Ventana breve sin uso del Portal. Conservar la fuente y un respaldo recuperable;
   comprobar proyecto `pfdvehcyauoncxeolcjc`, Session pooler 5432, rol postgres,
   TLS verify-full con CA aprobada y verificación del hostname.
2. Confirmar 0058/0059 instaladas, 0060 ausente, REAL activo, 0057 desactivada y ausencia
   de deriva en la vista, sus columnas/ACL y las dependencias RLS/0058. Contrastar el
   SHA-256 aprobado del SQL. Cualquier divergencia desconocida detiene la instalación.
3. Reutilizar el ejecutor individual de 0059: una sola transacción, lock_timeout 5 s y
   statement_timeout 60 s. Ejecutar solo el cuerpo de 0060 y registrar exclusivamente
   `20261127006000`, nombre `0060_driver_settlement_isolation`, con la fuente íntegra en
   el historial. El ejecutor debe extraer las envolturas externas BEGIN/COMMIT de la fuente
   para incluir también el registro y las comprobaciones dentro de la misma transacción.
   No usar db push, seed ni migraciones pendientes adicionales.
4. Antes del COMMIT: comprobar security_invoker, definición, columnas, ACL, RLS y ausencia
   de cambios en registros/finanzas. La única diferencia de esquema autorizada es la vista.
   Notificar la recarga PostgREST dentro de la transacción. Ante error: ROLLBACK.
5. Después del COMMIT: lectura del historial único y estado de la vista. Ante resultado
   incierto, comprobar primero historial/definición; no reintentar automáticamente.
6. Publicar posteriormente el frontend validado mediante autorización separada. El backend
   corregido protege también al frontend anterior, pues mantiene columnas y contrato.
   La corrección visual previa pendiente debe conservarse y revisarse en el paquete.
7. Validación autenticada de Erick y Roner: sus listados/resúmenes actuales deben quedar
   vacíos, sin las siete liquidaciones QA; consultas ajenas y QA no deben devolver filas.
   No crear servicios, cobros o liquidaciones de prueba en producción.

No recuperar la vista vulnerable como rollback de seguridad. Un error previo al COMMIT
revierte la transacción; un problema posterior requiere detener el uso afectado y preparar
una corrección hacia delante con nueva autorización. No modificar datos para acomodar
el frontend ni reactivar accesos QA.

Pendientes: autorización de instalación y publicación; validación autenticada posterior.
La vulnerabilidad publicada continúa existente hasta instalar la corrección backend.

**Dictamen: APTO para solicitar autorización de instalación individual de 0060.**
