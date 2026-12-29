# Procedimiento obligatorio de publicación de ELARA Transport

Declarar `scope: frontend`, `backend` o `mixed` en nuevas publicaciones.
Frontend exige prueba pinada de compatibilidad con el backend publicado,
conservación de sus fuentes y sincronización del paquete con el workflow;
no admite migraciones, credenciales ni conexiones a la base de datos. No
fabricar una migración vacía para publicar frontend. Las comprobaciones
temporales SQL, respaldo y restauración descritas abajo corresponden a los
alcances backend y mixto. La prueba histórica de compatibilidad frontend no
debe presentarse como una consulta nueva de la versión productiva.

Para preparar, auditar, ensayar o ejecutar publicaciones, leer primero
[docs/publication/PROCEDURE.md](docs/publication/PROCEDURE.md) y utilizar
`node scripts/publication.cjs` con un manifiesto `elara.publication.v1`.
Es el procedimiento oficial; no crear otra familia `temp/NNNNdeploy-*`,
comparadores alternativos, extractores SQL particulares o bypass de sus gates.

Los respaldos backend/mixtos requieren la cápsula cifrada de seguridad de la
misma instantánea y la equivalencia integral de la copia. La auditoría sin
migración usa `node scripts/publication.cjs restore-check`; no sustituye los
gates de la publicación. No escribir catálogos internos ni reparar producción
para igualarla a una restauración. Conservar las diferencias de procedencia del
proveedor y bloquear cualquier pérdida o ampliación de permisos efectivos.

Reutilizar evidencias sólo si sus hashes, dependencias, resultados y contexto
siguen siendo válidos. Versión productiva, respaldo/restauración recientes,
Auth, permisos, economía, concurrencia, COMMIT y publicación pública requieren
las comprobaciones temporales del procedimiento. No interpretar snapshots
antiguos como autorización de cambios futuros.

Las publicaciones productivas requieren autorización explícita del usuario,
manifiesto y destino exactos. La existencia de una credencial o un certificado
no autoriza una acción. Una tarea exclusivamente local nunca permite conexión
productiva, migración remota, commit, push o despliegue. No ejecutar operaciones
económicas reales de prueba ni activar funcionalidades fuera del alcance.

Diagnosticar y corregir defectos auxiliares dentro del alcance autorizado,
con evidencia verificable, corrección generalizable mínima y regresión local;
no pedir autorizaciones redundantes si ya están concedidas. Parar ante riesgo
real, concurrencia no acreditada, defecto funcional, alteración económica,
COMMIT incierto o ampliación de alcance. No reintentar a ciegas ni aumentar
límites. Conservar intentos y rollback anteriores; una nueva ejecución usa
otro directorio y una reconciliación explícita de la versión efectiva.

Validación local del procedimiento: `node tests/publication/validate.cjs`.
No eliminar auxiliares históricos: consultar el inventario de dependencias y
preservar primero las evidencias. Una necesidad no cubierta debe resolverse
en los módulos comunes con pruebas; cualquier auxiliar específico excepcional
debe justificar por qué no basta una declaración del manifiesto.

Los cambios ordinarios de contexto requieren la reconciliación nativa de
scripts/publication/session-activity.cjs: misma identidad/sesión, roles
preautorizados, vigencia y auditoría append-only íntegra. No excluir
APP_INVARIANT_active_context ni audit_logs indiscriminadamente; bloquear
transiciones, ampliaciones de privilegios o ámbitos cuya legitimidad no se
pueda demostrar. No modificar sesiones productivas para igualar capturas.
