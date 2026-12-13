# Acuerdos económicos por vigencia — 0086

Implementación exclusivamente local. No se han consultado sistemas remotos ni
activado acuerdos, cambiado usuarios o registrado operaciones reales.

## Contrato

- Migración aditiva `20261213163029_0086_dated_settlement_agreements.sql`, creada
  con el CLI después de comprobar que 0086 estaba libre; depende de 0084 y 0085.
- `selection_version=1` conserva los acuerdos fijos existentes. El valor
  predeterminado sigue siendo 1; ninguna fila se activa como versión 2.
- `selection_version=2` opta explícitamente por excepción individual vigente >
  regla general vigente, reutilizando `service_percentage`, `settlement_rules`
  y `driver_settlement_overrides`. No existe otro motor de porcentajes.
- Las reglas iniciales existentes siguen proponiendo 35 % para internos y 90 %
  para externos. Las fórmulas v4/v3 y el IVA configurado del acuerdo no cambian.
- La fecha para elegir el porcentaje procede del devengo confirmado
  `service_financials.tax_point_at`, convertido a Europe/Madrid. Las vigencias
  existentes son días civiles inclusivos, sin precisión intradía.
- La fecha del cierre conserva su función de delimitar el periodo de liquidación;
  no se cambia la periodicidad. No se inventa un devengo si falta el dato.
- Solo servicios creados después del acuerdo y con devengo dentro de su vigencia
  pueden optar a la selección nueva. Los anteriores conservan sus contratos.
- Vencida una excepción se recupera la regla general de ese día. Si falta o es
  ambigua, o incumple el margen externo, la operación se bloquea.

## Historia, autorización y concurrencia

Los componentes inmutables conservan porcentaje, origen, referencia de regla o
excepción, versión de cálculo y acuerdo. La selección nueva añade versión de
selección, fecha y timestamp de devengo como procedencia del porcentaje. Las
relecturas de componentes ya generados recuperan su porcentaje registrado; los
recálculos continúan agregando los snapshots existentes.

Para tipos/conductores que hayan optado por la selección nueva, los cambios de
configuración requieren Superadmin y auditoría. Solo se programan para días
futuros. Se permite acortar una vigencia hasta hoy, inclusive, conservando el día
completo y pudiendo iniciar su sustitución mañana. No se permite cambiar o borrar
porcentajes pasados. Las excepciones ya registradas antes de optar se respetan.

Las exclusiones de excepciones existentes y la exclusión añadida para reglas
generales impiden solapamientos, también en inserciones concurrentes. Los
planificadores y el validador se adaptan mediante sustituciones exactas con hashes
de dependencia; discrepancias abortan toda la transacción. No se conceden permisos
directos ni nuevas RPC públicas. Se mantienen los filtros REAL/QA y los permisos
administrativos existentes.

## Validación y siguiente paso

Prueba focalizada: `node tests/dated-agreements-0086.local.cjs` sobre PostgreSQL
17.12 en loopback, base aleatoria desechable y fixtures sintéticos. Cubre regresión
v1/v2/v3/v4, fórmulas y redondeos, selección, vencimientos, restitución, devengo
distinto del cierre, Madrid/DST, snapshots, recálculo, permisos y REAL/QA. También
ejecuta generación autenticada y carreras con dos conexiones.

El resultado definitivo, SHA-256 e integridad de archivos se guardan en
`temp/0086-local-result.json`. No se han cambiado interfaces, pagos, compensación
de efectivo ni los motores de cálculo. La integración con el alta y su interfaz
permanece fuera de este encargo. Una publicación futura requiere autorización,
respaldo restaurable, ensayo y verificación de dependencias; no debe insertar
acuerdos durante la instalación. Ante fallo previo al COMMIT, ROLLBACK; después
de uso real, conservar historia y corregir mediante otra migración aditiva.
