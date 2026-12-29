# Incorporación del procedimiento y filtros de Pages

Validación del 29 de diciembre de 2026. Alcance: workflow de Pages, incorporación del procedimiento consolidado y evidencias. No hay cambios en código funcional ni migraciones.

## Dependencias y filtros

La construcción ejecuta `node scripts/package-pages.cjs build` y `verify`. El script importa sólo módulos nativos de Node, lee `scripts/pages-package.json` y copia/verifica sus 62 entradas de `src`. No instala dependencias npm ni consume `package.json`/lockfile. `dist/pages` es una salida generada, no una entrada.

Se incorporan **64 rutas literales** al push de `main`: las 62 entradas públicas y los dos archivos del empaquetador. El test exige igualdad exacta con el manifiesto, sin globs ni rutas duplicadas. Una ampliación de la lista exige sincronizar ambos archivos; modificar el manifiesto ya provoca despliegue. Los archivos fuera de la lista, incluido un simulador nuevo dentro de src, no provocan publicación.

Documentación, tests, simuladores, herramientas de desarrollo/publicación, SQL y dependencias npm de desarrollo no intervienen en este build. El propio workflow queda fuera de su filtro automático: una modificación exclusivamente operativa se publica sólo mediante ejecución manual autorizada si realmente hace falta. Se preserva `workflow_dispatch`, con confirmación booleana explícita `confirm_deploy=true` y job restringido a `refs/heads/main`.

No se modifican las acciones de checkout/construcción/upload/deploy, permisos, nombre del job, entorno `github-pages` ni política de concurrencia. No se utilizan mensajes skip-ci ni se desactivan workflows para evitar el despliegue.

## Pruebas y protecciones

`node --test tests/pages-workflow-triggers.test.cjs`: **11 pruebas superadas**. Comprueban las 64 entradas, cada recurso y dependencia individual, exclusión documental/interna/npm, caso mixto, otra rama, cambio exclusivo del workflow/consolidación, dispatch confirmado y conservación de controles. Se utiliza el contrato simple de rutas literales del YAML; no se simula un servicio remoto de GitHub Actions. La sintaxis y los contratos de Actions se validaron adem?s con **actionlint v1.7.12**, salida 0, descargado de su repositorio oficial y verificado contra el checksum publicado: [evidencia](evidence/actionlint.json).

Las [reglas oficiales de filtros](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax) combinan rama y rutas; GitHub advierte que filtrar un workflow obligatorio puede dejar un check pendiente. Las consultas autenticadas de sólo lectura a GitHub acreditaron `main` sin protección de rama, sin reglas efectivas ni rulesets, y sólo el workflow Pages activo. El entorno de Pages conserva su política personalizada para la rama `main`. No se cambió ninguna protección. Evidencia: [github-protections-before.json](evidence/github-protections-before.json).

Antes de commit/push se verifica el diff exacto: ninguna ruta de las 64 entradas cambia; un único commit sobre el HEAD remoto conocido y menos de 300 archivos. El push debe quedar excluido por el workflow corregido que contiene ese mismo commit. La confirmación posterior consulta las ejecuciones por SHA y el HEAD remoto, sin disparar dispatch ni despliegues.

## Reutilización y conservación

Los 113 hashes originales se comprobaron antes de editar la documentación. Las 148 comprobaciones y nueve escenarios PostgreSQL siguen válidos: no cambió ningún módulo ejecutable de ese procedimiento ni su toolchain. Sus resultados y log unitario se copian al expediente versionado; respaldos cifrados, datos locales de ensayo, credenciales y scripts de acceso temporal no se incorporan a Git. El manifiesto previo se conserva en `evidence/consolidation-approved-manifest.json`; el actual actualiza únicamente hashes/documentación y evidencias de esta incorporación.

El paquete público mantiene 62 recursos y SHA-256 `c864756dc0852bf6dfd17c57090a4726f879b68b073db5599bec742c99bd2646`, aprobado en 0109. No se accede a Supabase ni se repiten operaciones económicas. Los auxiliares históricos permanecen conservados para la auditoría residual futura. Los cambios locales ajenos a esta incorporación se excluyen del commit.

Limitación operativa: mantener sincronizadas las rutas al cambiar el manifiesto y volver a revisar protecciones si se configuran checks obligatorios en el futuro. Las credenciales y respaldos DPAPI continúan siendo locales; el commit no contiene esos materiales.
