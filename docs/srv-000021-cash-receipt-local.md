# SRV-000021 — cronología resuelta y propuesta local 0073

Fecha: 2026-12-06. Base Git: ab79abe0bd0dfca5af4cdd136fe4133f0009d786.
Sin instalación, escrituras de negocio, commit, push ni despliegue. La propuesta
0073 sigue exclusivamente local; última migración observada en producción: 0072.

## Diagnóstico del selector (corrección conservada)

El formulario administrativo leía cash_accounts con readAll, pasaba las filas a
indexRecords y luego usaba getCollection. indexRecords clasifica el ámbito, pero
no actualiza la colección. La identidad de Servicios no incluye cuentas: se
descartaba la lectura fresca y se consultaba una caché vacía u obsoleta. La prueba
con HEAD falla en seis de nueve casos de selección; la corrección pasa los nueve.
Ahora se usan las filas recién autorizadas, con filtros REAL/QA, estado activo,
moneda y tipos central/administrative. No hay recuperación desde caché al fallar
la lectura. El mensaje explica la ausencia de cuentas admisibles y advierte que
este cobro administrativo no sirve para dinero bajo custodia del conductor.

Existen cuentas REAL activas EUR. Las políticas cash_accounts_select_admin y
operation_scope_real_only permiten la lectura administrativa autorizada. No se
modifican RLS ni sus permisos. Añadir cuentas driver al selector sería incorrecto:
close_admin_service_financial y register_service_payment rechazan ese destino.

## Cronología definitiva y evidencia

El propietario confirma expresamente: SRV-000021, cliente arelis repsol,
05/12/2026, Europe/Madrid; precio y efectivo 15 EUR; receptor Roner De Aquino;
cobro a las **05:55 con precisión de minuto**, después de finalizar, sin anticipo.
Esta confirmación sustituye las declaraciones temporales anteriores de 05:00 y
aproximadamente 05:19. No se trata ya de una hora aproximada indeterminada, sino
de un minuto identificado. No se afirma que exista observación de segundos,
firma de Roner, justificante bancario ni documento adicional no aportado.

| Hecho | Hora Europe/Madrid del 05/12/2026 | Fuente |
| --- | --- | --- |
| Inicio programado | 05:00 | Servicio y confirmación del propietario |
| Aceptación | 05:19:05.200131 | Asignación histórica |
| Inicio registrado | 05:19:17.801296 | Progreso y evento de inicio |
| Esperando pasajero | 05:29:43.589565 | Progreso/evento |
| Pasajero a bordo | 05:44:14.318031 | Progreso/evento |
| Finalizando | 05:54:38.337344 | Evento |
| Finalización registrada | 05:54:51.847667 | Progreso, cierre y evento |
| Recepción real de 15 EUR | **05:55, precisión minuto** | Declaración expresa del propietario |

Los eventos acreditan ejecución registrada por Roner, pero no son por sí solos un
recibo de efectivo. La declaración del propietario aporta la recepción física.
El intervalo declarado completo es posterior al cierre registrado: no se
sustituye el cobro por el timestamp de cierre ni por el horario programado.
El devengo almacenado es 05:00 Madrid y la revisión fiscal existente declara
ordinary_transport_no_advance; no se modifica ni se deduce de él la hora de cobro.
La evidencia disponible satisface los controles técnicos de cronología y
identidad de 0073, conservando su procedencia y precisión explícitas. No se emite
una certificación fiscal independiente de la declaración y revisión existentes.

Referencias verificadas mediante SELECT autorizados:

- Proyecto pfdvehcyauoncxeolcjc. Servicio de6d4b6e-0147-4007-810d-21d7f0efa1e3.
- Financiero 90d037f8-aba3-482e-8092-6c57443f77d4: definitivo 15 EUR,
  pagado cero, pendiente 15. Sin pagos ni movimientos vinculados en la nueva lectura.
- Asignación histórica 85717994-5757-43d0-b8c8-cebbe92cf280: aceptada y finalizada,
  conductor be5d5819-0186-47ba-81ab-c18eea9a8589 (Roner).
- Cierre 9dbf5c46-509d-4cf8-9565-f7e07047905a por ese conductor y asignación.
- Evento de inicio 8c9850e9-1b8f-4a05-b4ee-4ccd0ba11863 y completado
  bc583b90-036d-4c88-afd3-7f9ebf63e216, coherentes con cierre y progreso.
- Custodia Roner c8f77cd8-bba1-44cc-944c-0d29d3cda427, activa EUR tipo driver.
  Central ff9f8909-406c-4e3b-a630-df7c8c274495; Erick
  057b822c-f879-4a94-9afd-88c38253f1f0. No seleccionar estas últimas para este cobro.
- PAY-000011 y CASH-000017 por 15 EUR pertenecen a SRV-000019;
  CASH-000018/000019 son su traslado de rendición. No son el cobro pendiente ni
  deben modificarse o reutilizarse. No hay duplicado vinculado a SRV-000021.

## Representación explícita de precisión de minuto

La propuesta original solo aceptaba un timestamp puntual. Se amplía la nueva
RPC aún no instalada con el parámetro p_received_precision, exact o minute.
Su valor predeterminado exact mantiene los ensayos del contrato puntual. El
registro de este caso DEBE enviar explícitamente minute; no se inferirá del texto.

Para el cobro confirmado se declarará:

- Hora de origen: 05/12/2026 05:55, Europe/Madrid, precisión minuto.
- Límite inferior técnico: 2026-12-05T05:55:00+01:00 = 04:55:00Z.
- Intervalo: [05:55, 05:56), equivalente a [04:55Z, 04:56Z).
- receipt_time.precision = minute.
- receipt_time.stored_timestamp_role = minute_lower_bound.
- receipt_time.lower_bound y upper_bound_exclusive conservados explícitamente.

Los ceros son una convención de almacenamiento del límite inferior, NUNCA
segundos observados. paid_at y occurred_at requieren un timestamp según 0050:
reciben ese límite. La semántica y el intervalo se guardan en service_payments.notes
y en la auditoría adicional obligatoria, dentro de la misma transacción. La fecha
actual de registro permanece separada en created_at y recorded_at. Los informes
deben describir esta evidencia como 05:55 (precisión de minuto), sin atribuir
exactitud al valor técnico 05:55:00. Reportes agrupa el pago por paid_at; elegir el
límite de minuto conserva el día confirmado y no altera los cálculos existentes.
No se han modificado pantallas de Reportes ni añadido una interfaz retrospectiva.

Controles conservadores: solo exact/minute, no nulo; fecha finita no futura;
minute exige alineación al inicio UTC del minuto y que el minuto completo haya
transcurrido. Su límite inferior debe ser posterior o igual al cierre acreditado,
al inicio y al devengo: un intervalo que solape esos límites se rechaza, no se
recorta ni se desplaza para hacerlo compatible. Una hora aproximadamente conocida
sin minuto definido no queda cubierta. El modo exact conserva sus controles
previos de inicio/devengo. UTC fijo en la función estabiliza evidencia y
fingerprint ante cambios de timezone de sesión.

## Reutilización y seguridad del contrato

cash_close_driver deriva al ejecutor del cierre y asignación histórica aceptada
y finalizada, sin necesitar una asignación activa. close_driver_service_financial
asigna correctamente custodia, pero fecha en el momento de registro; la RPC
administrativa con fecha no permite cuentas driver. El helper privado
cash_service_close ya admite la fecha histórica y se reutiliza sin modificarlo
ni conceder acceso directo a authenticated.

0073 añade solo public.record_driver_cash_receipt con firma
(uuid,uuid,timestamptz,numeric,text,text,text,text), un parámetro con default.
No crea tablas ni reemplaza funciones existentes ni modifica 0050–0072.
Autentica al propio conductor ejecutor REAL, exige asignación esperada, evidencia
y motivo, y permite solo un cobro inicial completo todavía no contabilizado.
No acepta cuenta ni conductor arbitrarios ni permite a Administración suplantar
a Roner. Permisos EXECUTE: solo propietario postgres y authenticated; PUBLIC,
anon y service_role sin EXECUTE. SECURITY DEFINER necesita controles explícitos
por actor/ámbito; search_path pg_catalog y TimeZone UTC fijos. RLS permanece intacta.

El helper conserva bloqueos solicitud → custodia → servicio → financiero,
idempotencia por actor/clave/payload y rechazo de cobro duplicado. La precisión,
intervalo y evidencia forman parte de notes y por tanto del fingerprint: cambiar
exact por minute bajo la misma clave no constituye un reintento válido.
Un pago, una asignación financiera y una entrada en custodia; pendiente cero.
Central y rendiciones anteriores permanecen intactas. La auditoría adicional es
obligatoria: si falla, revierte todos los efectos. Reintento idéntico recupera el
mismo recibo; get_financial_close_receipt permite consultar una respuesta incierta.
No se fabrican movimientos manuales ni una nueva entrega física de efectivo.

## Pruebas y estado financiero

El ensayo nativo usa PostgreSQL 17.12 en 127.0.0.1:15436, base desechable y datos
sintéticos; no conecta a producción. Aplica la cadena real de contratos hasta
0072 y la nueva 0073. Verifica que todas las funciones/ACL previas y filas sigan
idénticas al instalar la propuesta. Incluye cronología, RLS/REAL/QA, titular,
idempotencia, doble envío concurrente con claves iguales/diferentes, COMMIT,
rollback de auditoría, recuperación tras desconexión, custodia, central,
rendiciones e integridad del libro completo. Las fechas de prueba no son
evidencia de negocio y no se reutilizan UUID de servicios reales.

Los nuevos casos de minuto comprueban intervalo y semántica persistidos, fecha de
registro diferenciada, cuentas correctas, fingerprint de precisión, cambio de
timezone de sesión, segundos no declarados, minuto incompleto/futuro, solapamiento
del cierre, concurrencia, rollback e integridad y fecha de Reportes. La prueba de
desconexión descarta una respuesta ya confirmada y reconecta; no se presenta como
una caída real del proveedor. Resultado final: **40/40 escenarios nativos
aprobados**, incluidas siete ampliaciones de precisión de minuto. Base de prueba
eliminada al terminar. Repetidas también **63/63 pruebas de regresión** del
selector, cierre, 0050, datos operativos y Reportes; sin omitidas ni fallos.
Las 1.167 pruebas globales anteriores eran satisfactorias; no se afirma haberlas
repetido en esta intervención de SQL/pruebas/documentación.

La instantánea completa de solo lectura anterior, 06/12/2026 17:40:03 Madrid,
pasó el verificador 0067 con cero bloqueos: 24 movimientos totales/11 REAL,
14 pagos/5 REAL. REM-000005/000006/000007 verificadas; saldos de libro Erick
20 EUR, Roner 45 EUR y central 55 EUR. Son saldos de libro, no certificación física.
Huella d857d54e3af9a9007b7830dad94f198864b07cb3f90c407b8ed0554bd5909c91.
Evidencia completa cifrada local en temp/srv21-final-readonly.dpapi; no se publica.
La nueva lectura focalizada confirma las mismas horas, importe pendiente y
ausencia de efectos del servicio, 0072 como última migración y ausencia de 0073.

## Instalación futura, separada del cobro (NO ejecutada)

1. Obtener autorización de instalación para este SHA y paquete actualizado.
   Verificar inventario, diff, pruebas pertinentes y archivos ajenos.
2. Confirmar destino, última migración 0072, ausencia de cualquier sobrecarga
   record_driver_cash_receipt y cambios incompatibles. Releer definiciones, ACL,
   RLS, triggers e integridad del libro completo, sin exigir cajas vacías.
3. Generar respaldo fresco cifrado y demostrar restauración aislada conforme al
   procedimiento del proyecto. No se ha generado un respaldo nuevo aquí.
4. Capturar línea base de servicios, asignaciones, cierres, financieros, pagos,
   movimientos y rendiciones, más contratos/ACL; conservarla cifrada.
5. Aplicar solo el cuerpo de 0073 dentro de la transacción controlada del proyecto,
   sin anidar el BEGIN/COMMIT del archivo. Registrar la migración en la misma
   transacción. Verificar una sola nueva función, firma de ocho argumentos,
   un default, propietario postgres, SECURITY DEFINER, search_path pg_catalog,
   TimeZone UTC y ACL exacto. No desactivar triggers ni cambiar RLS.
6. Comparar todas las filas y contratos previos con la línea base e integridad.
   Ante diferencia inesperada, ROLLBACK; no reparar datos para pasar el control.
   Tras COMMIT verificar historial, firma/ACL, datos e integridad con solo lecturas.
7. El selector frontend requiere publicación autorizada y paquete/manifiesto
   verificados. No existe botón de registro retrospectivo. Instalar la función
   no contabiliza efectivo ni autoriza por sí solo el pago real.

No borrar datos ni reinstalar migraciones como recuperación improvisada tras
COMMIT; detener el uso y preparar corrección autorizada si aparece un defecto.

## Registro real posterior, con autorización específica (NO ejecutado)

1. Releer servicio, financiero, pagos, movimientos y recibos por todas sus
   referencias. Deben seguir total 15, pagado cero, pendiente 15 y sin duplicado.
   Confirmar asignación histórica/cierre, Roner y cuenta driver REAL activa EUR.
   Recalcular línea base de todas las cajas; no asumir saldos actuales futuros.
2. Conservar como evidencia la declaración real del propietario: recepción por
   Roner el 05/12/2026 a las 05:55 Europe/Madrid, precisión minuto, al finalizar,
   sin anticipo. No atribuir firma ni segundos observados. Documentar la razón
   real del registro tardío. Si cambia un dato, detenerse y revisar.
3. Obtener autorización explícita del registro real. La operación propuesta
   requiere la sesión propia habilitada de Roner; Administración no puede
   ejecutarla en su nombre, ni se preparan credenciales o claims artificiales.
   Si se necesita actuación delegada, hace falta otro contrato autorizado.
4. Generar y conservar una clave única entonces, no durante estas pruebas.
   Congelar payload: servicio y asignación históricos anteriores, importe 15,
   p_received_at = 2026-12-05T05:55:00+01:00 (límite técnico),
   p_received_precision = minute, evidencia y motivo reales. El intervalo no es
   un payload con segundos observados; es la representación del minuto declarado.
5. Invocar una sola vez record_driver_cash_receipt. Si respuesta incierta,
   consultar get_financial_close_receipt y reintentar únicamente misma clave y
   payload. Nunca cambiar fecha, precisión o clave para sortear un error.
6. Verificar un pago completado 15 EUR y asignación financiera correcta; una
   entrada de custodia Roner por 15 enlazada al pago; pagado 15 y pendiente cero;
   precio, IVA y base intactos. paid_at/occurred_at deben ser el límite inferior;
   notes y auditoría deben conservar precision minute, intervalo y rol de límite,
   actor/receptor, evidencia y fecha actual de registro diferenciada.
7. Confirmar custodia +15 contra la línea base inmediata, central sin efecto de
   esta operación, rendiciones/demás servicios intactos y libro íntegro. Reportes
   incluirá el pago en 05/12/2026; cualquier presentación de la evidencia debe
   decir 05:55 con precisión de minuto. No crear rendición ni movimiento manual.

## Paquete e integridad

SHA-256 definitivo SQL 0073: **a04ba57ff370914fed17374f2838e4999a0b1a05ed328ac41cd55d2fb2ae0119**.
El inventario docs/srv-000021-cash-receipt-hashes.json congela los seis archivos
de alcance y se excluye a sí mismo para evitar circularidad. Fuera quedan temp,
credenciales, respaldos y evidencias privadas. Alcance: financial-close.js, su
fixture de pruebas, prueba de selección, ensayo nativo, propuesta SQL y este informe.
La corrección del selector/frontend no se ha ampliado para registrar custodia.

Dictamen: **APTO para solicitar autorización**; cronología de SRV-000021 resuelta.
0073 con precisión de minuto preparada para solicitar autorización de instalación
y, por separado, de registro controlado. La confirmación del propietario es la
fuente de recepción real; no sustituye la sesión autorizada de Roner ni el
preflight/respaldo pendiente. No se ha instalado ni registrado nada en producción.

Verificación final: git diff --check satisfactorio; HEAD ab79abe sin cambios,
índice vacío, ningún cambio en los archivos rastreados ajenos al alcance ni en
los 14 archivos preexistentes sin seguimiento, comprobados por SHA-256 contra la
instantánea inicial. Contratos y migraciones 0050–0072 intactos. Se actualiza el
inventario del paquete para este nuevo SQL y estos resultados.
