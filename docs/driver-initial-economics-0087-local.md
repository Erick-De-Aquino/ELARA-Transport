# Alta de Conductores con condiciones económicas iniciales — 0087

APTO LOCAL. Sin conexiones ni cambios de producción, commit, push o despliegue.

## Alcance

`catalog-admin.js` integra las condiciones inmediatamente después del tipo en
las dos modalidades del modal existente. El tipo se selecciona expresamente.
No se añaden estilos, pantallas, invitaciones ni vínculos de acceso al portal.

`get_driver_initial_economic_configuration` consulta `settlement_rules` para cada
tipo, moneda EUR y vigencia del día en Madrid. El frontend no contiene porcentajes
generales predeterminados. La configuración entrega versión de cálculo, IVA,
fecha y huella de la regla; una lectura fallida o incoherente bloquea el alta.
Los valores iniciales vigentes son 35 %/v4 para internos, sin IVA añadido a su
remuneración, y 90 %/v3 más IVA provisional para externos. El IVA del servicio se
consulta en la política existente; el IVA provisional del colaborador y el margen
mínimo conservan los valores del modelo 0084.

`admin_create_driver_with_economics` ejecuta ficha, condiciones generales,
excepción opcional, auditoría y recibo en una sola transacción. Reutiliza el alta
0048/0059 y el aprovisionamiento 0061 sin cambiar sus firmas. Usa un UUID interno
nuevo para evitar adoptar accidentalmente un recibo de una ficha anterior.
El recibo exterior conserva el UUID estable del intento. Una regla desactualizada
produce rechazo antes del alta; un fallo posterior revierte también ficha,
custodia inicial y recibos. La respuesta incierta se reconcilia con el mismo
identificador y argumentos, sin crear otro intento automáticamente.

Administrativo conserva el alta de persona nueva con condiciones generales.
Una autorización privada, limitada al actor, ficha nueva, términos exactos y
transacción, permite registrar únicamente esa configuración inicial. El ticket
se elimina antes de COMMIT y no es accesible para roles API. Los demás acuerdos
siguen requiriendo Superadmin. La modalidad sobre identidad existente y las
excepciones siguen siendo exclusivas de Superadmin; no se amplían roles.

Las excepciones se insertan en `driver_settlement_overrides`, con porcentaje,
fechas inclusivas, motivo, responsable y auditoría. El acuerdo se registra con
selección 2 y base general: la excepción no sustituye permanentemente la regla.
0086 resuelve su aplicación y restitución según el devengo de Madrid. Cambiar de
tipo o modalidad descarta los datos de excepción para evitar mezclas de borradores.

## Validación

- 17/17 pruebas del flujo, permisos, identidades, propuestas configurables,
  errores de lectura, respuestas inciertas, doble envío y recibo económico.
- 5/5 regresiones focalizadas de Conductores en `catalog-admin.test.cjs`.
- 33/33 escenarios PostgreSQL 17.12 en base aleatoria desechable y loopback;
  incluyen las regresiones v1/v2/v3/v4/0086, alta de ambos tipos y modalidades,
  excepción con vencimiento, rechazo de configuración obsoleta, permisos efectivos
  de Administrativo, rollback íntegro, rechazo de dependencias ausentes y conservación histórica.
- Chromium 390/1440 px: propuestas, excepción, cambio de tipo, controles,
  confirmación de identidad, reapertura, teclado, scroll, ausencia de
  desbordamientos y un único envío simulado. No se envían operaciones reales.

Inventario, SHA-256 y comprobación de archivos ajenos: `temp/0087-local-result.json`.
La generación, periodicidad, conciliación, pagos y migraciones históricas no se
modifican. El ticket no concede administración general de condiciones económicas.

## Publicación posterior

Requiere autorización independiente. Verificar primero 0084–0086 y respaldo
restaurable; instalar únicamente 0087 después de comprobar dependencias. La
instalación no crea acuerdos ni perfiles. Publicar después el frontend y actualizar
su manifiesto, conservando las verificaciones de bytes de índice y checkout.
Con backend antiguo, el nuevo formulario queda bloqueado de forma segura cuando
no puede leer el contrato 0087. Las pruebas reales de alta requieren autorización
específica; no forman parte de esta intervención.
