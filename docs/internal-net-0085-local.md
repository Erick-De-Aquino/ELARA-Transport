# Conductores internos: cálculo v4 — 0085

Solo implementación y validación local. Requiere 0084; no se ha instalado ninguna migración ni contactado con producción.

## Regla y activación

- `elara_private.internal_settlement_agreements`: porcentaje predeterminado 35 %, IVA del servicio 10 %, ambos configurables y contrastados con `settlement_rules` / `driver_settlement_overrides`. No se modifica ninguna regla existente.
- Los acuerdos son privados, inmutables, auditados, con motivo, responsable, vigencia sin solapamientos y corte temporal impuesto por servidor. La migración no inserta acuerdos ni concede permisos para escribir directamente esa configuración.
- Solo pueden referirse a conductores internos activos REAL; una excepción debe pertenecer al mismo conductor. Registrar un acuerdo requiere Superadmin válido, además de acceso servidor autorizado.
- Solo son elegibles servicios creados después del registro del acuerdo y finalizados en su vigencia, usando fecha de Madrid. No se reprocesan servicios anteriores.
- RPC explícitas: `preview_internal_settlement_v4` y `generate_internal_settlement_v4`, con la autorización administrativa existente. La ruta v2 bloquea servicios que requieren v4, en lugar de aplicarles una fórmula incorrecta.

## Importes y compatibilidad

La comisión es `round(base_imponible * porcentaje / 100, 2)` con `NUMERIC`. No se añade IVA a la remuneración interna. Se usa el precio definitivo almacenado, comprobando base, IVA, total y tasa; una discrepancia se bloquea, sin cambiar impuestos del servicio.

Ejemplo comprobado: cliente 110 €, base 100 €, IVA repercutido 10 €, comisión y pagable del conductor 35 €, IVA de remuneración 0 €, diferencia económica ELARA 65 € antes de costes laborales/operativos. Los 75 € retenidos en bruto **no son** esa diferencia económica.

Los snapshots v4 conservan `gross`, `taxable_base`, `output_vat`, `output_vat_percentage`, `driver_percentage`, `driver_commission`, `driver_remuneration_vat`, `driver_payable`, `elara_economic_difference`, `gross_retained` y acuerdo. La cabecera agrega solo servicios v4 e incluye `v4_service_count`; en periodos mixtos los componentes anteriores mantienen snapshot NULL y cálculo v2.

Los campos heredados conservan su significado: base de cálculo bruta, remuneración pagadera, bruto retenido, reservas y pagos. No cambian periodicidad mensual, reservas/conciliación, movimientos, rendiciones ni pagos. La generación reutiliza los bloqueos, restricciones de unicidad y flujo transaccional existentes.

Solo se amplían los validadores, recálculo y plan compartidos imprescindibles, diferenciados por versión. Dependencias originales fijadas por MD5: una discrepancia aborta la transacción completa. Las funciones exclusivas v3, su fórmula, snapshots, tablas y contratos permanecen intactos. Las versiones 1/2 mantienen sus ramas anteriores.

## Pruebas focalizadas

`node tests/internal-net-0085.local.cjs`: PostgreSQL 17.12 en loopback, base aleatoria desechable y fixtures sintéticos. Incluye historia v1 creada antes de 0046 sin desactivar triggers, liquidaciones v2/v3 previas a 0085, conservación de filas/reglas/RLS/ACL/propietarios y definiciones v3; ejemplo; 10.000 importes decimales y empates de medio céntimo; porcentajes/tasas configurables; mes mixto; recálculo; fuente individual propia/ajena, motivo y vigencias; inmutabilidad; permisos y REAL/QA.

También se comprueba rollback de cabecera ante fallo inyectado al insertar componentes y generación concurrente con dos conexiones autenticadas: un único derecho por servicio. Ninguna prueba usa credenciales ni datos de producción.

Resultado final e inventario: `temp/0085-local-result.json`. No se han repetido suites globales ni pruebas de interfaz.

## Límites y siguiente etapa

Backend inactivo preparado localmente. La configuración visual, selección en el alta y activación real de acuerdos no forman parte de esta fase. El frontend validado hasta v3 todavía rechaza v4; su adaptación requiere autorización independiente antes de generar v4 en producción. No se ha ampliado ese ámbito.

Una instalación futura requiere autorización, 0084 presente, hash exacto, respaldo restaurable y ensayo. No crear acuerdos durante la instalación. Ante fallo previo al COMMIT, ROLLBACK; después de uso real, conservar historia y corregir mediante migración posterior, sin convertir liquidaciones a versiones anteriores.
