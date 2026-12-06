# Correcciones posteriores a 0071 — preparación exclusivamente LOCAL

Base: `f168163a6d99c4c5f3275403892585e349354216`. No se ha consultado ni modificado producción. Los datos de SRV-000022, PAY-000014 y CASH-000024 proceden del contexto proporcionado por el propietario; esta intervención no certifica una lectura nueva de esos registros.

## Diagnóstico y solución de las seis correcciones

1. **Distribución vertical.** El contenedor flexible alineaba el conjunto indicador/tarjeta al inicio y dejaba todo el espacio libre debajo. Ahora usa centrado seguro cuando cabe; cuando no cabe mantiene el inicio accesible y desplaza únicamente el contenido secundario. El pie conserva su espacio y las áreas seguras existentes. El halo del indicador sobresalía 15 px, más que la separación disponible en pantallas bajas: queda contenido dentro del indicador. Se conservan altura dinámica, encabezado, gesto y teclado del deslizador.
2. **Precio previsto.** Se añade una variante compacta usada exclusivamente por la tarjeta activa: «Precio previsto: 45,00 €», centrada. Los demás contextos conservan «IVA incluido». No se alteran importes ni cálculos. Una regla posterior de flexbox impedía el centrado inicial: la variante activa tiene ahora especificidad suficiente y una prueba de estilo calculado en Chromium.
3. **Contacto.** El adaptador solo tomaba `primary_passenger_phone`; la RPC histórica obtiene ese campo de `service_passengers.phone`, sin fallback al teléfono de la ficha individual, que vive en `persons.phone`. La lectura general de personas está protegida: no se amplían políticas ni grants para resolverlo. Además, `formatPhoneHref('')` producía `#`; `aria-disabled` no impide activar un enlace. Ese hash vacío se interpreta como Dashboard, denegado al contexto conductor, y el router vuelve a Mis servicios. La nueva interfaz no genera ningún enlace cuando el teléfono falta o es inválido. Para un contacto válido genera exclusivamente `tel:` y conserva el botón de copia, sin ruta a Clientes.

   La nueva RPC `get_driver_service_contact(service_id, assignment_id)` devuelve solo asignación, teléfono y procedencia. Requiere usuario y sesión vigentes, contexto conductor REAL, asignación propia **aceptada y no finalizada**, y servicio no terminal. Rechaza asignaciones pendientes, ajenas, anteriores y servicios QA, inexistentes o completados. Prioriza el pasajero principal inequívoco (o el único pasajero), su persona explícitamente enlazada y, si falta teléfono, la persona del cliente individual. El fallback se etiqueta «Contacto del cliente», sin afirmar que corresponde a un pasajero diferente. No se usa un teléfono de facturación de empresa como contacto de pasajero. Se consulta al final de la carga del servicio, falla cerrado y no se conserva en storage.

   El periodo nuevo de acceso termina al completar, cancelar o perder la asignación. La RPC histórica de overview no se modifica: sus campos históricos de pasajero forman parte del contrato anterior. La nueva lectura no añade teléfonos de cliente a servicios históricos. Una pantalla ya abierta no puede retirar conocimiento de un teléfono visto previamente; la autorización se vuelve a comprobar en cada lectura de la RPC.
4. **Botón redundante.** «Modificar precio» se oculta al abrir los campos y reaparece al volver sin guardar. No cambia la coordinación financiera.
5. **Importe destacado.** El código anterior ya actualizaba importes válidos en `input`; no se ha demostrado localmente que un valor válido dejase siempre el anterior. Sí se reproduce que una entrada incompleta o inválida deja el importe anterior destacado. Ahora se distinguen explícitamente el previsto original y el importe que se confirmará/cobrará, se muestra el nuevo válido y se sustituye el inválido por «Importe no válido». Se bloquea «Cobrado» con importe inválido/cero o motivo fuera de 10–2000 caracteres; el motivo también dispara la validación. Los casos sin cargo siguen en la vía excepcional existente. No se registra nada al escribir.
6. **Ejecutor histórico.** El detalle solo resolvía conductor y vehículo desde una asignación vigente; al finalizarla perdía ambos. Ahora, para completados, exige un único cierre `completed`, su `assignment_id` enlazado, asignación finalizada con aceptación y fechas válidas, y concordancia con el conductor del cierre cuando existe. No utiliza la última reasignación, el conductor que confirmó el precio ni vínculos actuales de vehículo. Si falta evidencia, hay ambigüedad o falla la lectura, muestra «No determinado». Para no terminales conserva la asignación vigente única. Distingue conductor interno de colaborador externo y presenta la finalizada separada de la ausencia de asignación vigente. Un desplegable contiene identificadores, fechas, cierre e historial de asignaciones, diferenciando ejecución acreditada de registros anteriores. Se limpia al abrir otra ficha o fallar una consulta.

## Migración aditiva preparada

`20261206124517_0072_driver_service_contact.sql`

SHA-256: `bc26b28fe180991dc11bea01ebc7c6353bb954996189341000596b5e8d9b11f0`.

Solo añade la RPC de lectura anterior, `STABLE SECURITY DEFINER`, `search_path=pg_catalog`, con controles explícitos de sesión/contexto/asignación y vistas de ámbito REAL. Revoca EXECUTE de PUBLIC, anon, service_role y authenticated, y lo concede únicamente a authenticated. No reemplaza funciones existentes, no modifica RLS, tablas, índices, datos, precios, pagos ni auditoría. La elevación acotada es necesaria para leer el teléfono sin abrir la tabla general de personas a conductores.

Los contratos 0050, 0063 y 0066–0071 permanecen sin modificaciones; los ensayos comparan sus definiciones y datos antes y después del DDL. La lectura no genera una operación ni exige un recibo de escritura. El cierre rápido conserva su clave, recuperación de respuesta incierta, rollback y exclusión de cobros duplicados.

## Validación

- Regresión global final sobre fuentes congeladas: **1158/1158**, sin fallos, cancelaciones ni omisiones.
- Pruebas específicas finales: **117/117**.
- PostgreSQL nativo **17.12: 37 escenarios** (10 de contacto/DDL/permisos y 27 del cierre rápido, incluidos COMMIT, rollback, concurrencia, idempotencia y rendición). Cero conexiones de producción.
- Chromium conductor: **8 dimensiones y 12 escenarios**, teclado/foco/Escape y viewport reducido con un campo enfocado. Se comprueban estilo calculado de centrado, halo sin solapamiento, slider visible, separación entre previsto y final, ausencia del botón redundante, importe incompleto bloqueado y ausencia de escrituras antes de confirmar.
- Chromium administración: **34 escenarios**, con seis casos de ejecución histórica en 320, 390, 640, 768, 1024 y 1440 px, más edición, detalles, historial, estados y navegación de teclado.
- Paquete local: **58 recursos**, SHA-256 agregado `368d8a309a41415ba2eb6fe09d06c45137f6ce7ece6e74571c9b6b9a2e11f37d`. El source_commit del paquete identifica la base, no un commit nuevo.
- `git diff --check` correcto. **451 archivos seguidos fuera del cambio y 14 archivos preexistentes sin seguimiento conservan sus hashes**, incluidos los diez ajenos. HEAD y staging intactos.
- Dictamen: **APTO en LOCAL**, pendiente de revisión y autorización independiente para instalar/publicar.

La comprobación de filtros para una publicación futura detecta normalización de bytes en `tests/service-summary-modal.test.cjs` y `tests/services-presentation.visual.cjs`. El manifiesto conserva los hashes de trabajo validados. Antes de un commit autorizado deberán conservarse sus blobs originales y verificarse índice/checkout limpio, siguiendo el procedimiento de 0071; en esta intervención no se prepara ningún commit ni se modifica configuración Git.

Evidencias locales en `temp/post0071-*.log`; los ensayos PostgreSQL exigen la instancia desechable `127.0.0.1:15436` y no tienen fallback remoto. Las pruebas visuales ejecutan Chromium con un perfil y servidor loopback propios, usando respuestas de prueba; no son comprobaciones autenticadas de producción.

## Archivos

- `src/css/pages.css`, `src/index.html`.
- `src/js/driver.js`, `src/js/service-pricing.js`, `src/js/services.js`.
- SQL aditivo 0072 indicado arriba.
- Nuevas pruebas `tests/post0071-contact.local.cjs` y `tests/post0071-presentation.test.cjs`.
- Pruebas actualizadas: `tests/driver-price.test.cjs`, `tests/driver-quick-close.test.cjs`, `tests/driver-quick-close.visual.cjs`, `tests/service-summary-modal.test.cjs`, `tests/services-presentation.visual.cjs`.
- Este informe y `docs/post-0071-corrections-local.hashes.json`.

## Instalación y publicación recomendadas — no autorizadas en esta intervención

1. Revisar informe y hashes, repetir las pruebas pertinentes y verificar que 0071 sigue siendo la última migración remota. No reinstalar 0070/0071.
2. Ejecutar preflight de integridad financiera con saldos y movimientos reales, y de servicios/asignaciones. Capturar huellas frescas de todos los registros existentes, incluidos SRV-000022, PAY-000014 y CASH-000024. No exigir cuentas vacías ni regularizar datos.
3. Generar respaldo fresco cifrado y verificar restauración aislada con datos, funciones, constraints, ACL y RLS. Ensayar el SQL exacto en la restauración. Ante drift, fallo o inconsistencia, detenerse.
4. Solo con autorización posterior, instalar exclusivamente 0072 en transacción, registrar su SQL exacto y verificar antes de COMMIT la nueva ACL y la igualdad de contratos, políticas y datos previos. Confirmar COMMIT y comparar nuevamente mediante lecturas.
5. Publicar el frontend después de verificar backend. Sin 0072 el contacto queda informativamente no disponible; no se intenta eludir RLS ni consultar el módulo Clientes. Un rollback de frontend no revierte cobros ni requiere eliminar registros históricos.
6. Crear un único commit limitado al inventario autorizado, preservando bytes y hashes en índice y checkout limpio, como en la recuperación de 0071. No cambiar configuración global ni ampliar `.gitattributes` sin autorización. Push normal, ejecución nueva de Pages, un único artefacto, success y contraste de los 58 recursos públicos.
7. Verificar sesiones autorizadas y no autorizadas mediante solo lectura. No cerrar ni cobrar servicios reales para probar. No abrir el marcador ni copiar teléfonos reales automáticamente durante una verificación técnica sin necesidad operativa.

## Límites

No se han probado teléfonos físicos Android/iOS, teclados reales ni lectores de pantalla físicos; las áreas seguras se mantienen mediante CSS y las alturas/teclado se ensayan con viewport de Chromium. Debe validarse la distribución en los dispositivos que motivaron la incidencia antes de considerar esa comprobación física terminada.

No se han completado llamadas reales ni comprobaciones de contactos de producción. La identidad histórica identifica el vínculo que conserva el cierre, sin inventar una fotografía del nombre o matrícula en el instante pasado: el modelo enlaza identificadores y muestra sus nombres/matrículas autorizados actuales. Una matrícula o un nombre que haya cambiado históricamente requeriría consultar evidencia histórica adicional, fuera de esta corrección.
