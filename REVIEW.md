# Instrucciones de revisión

Kairos guarda pendientes de trabajo de personas reales y el repositorio es público. Una
revisión sirve si encuentra lo que las pruebas no ven.

## Qué es grave aquí

- Que alguien vea o cambie lo que no le toca: un miembro que ve lo de otro, un jefe que ve
  otro equipo o completa por su gente, una ruta o una herramienta del MCP sin la comprobación
  de rol y equipo.
- Fallas en la sesión, la verificación en dos pasos (TOTP y códigos de recuperación), los
  navegadores de confianza, Cloudflare Access u OAuth del MCP.
- Una herramienta del MCP que escribe sin que la conexión tenga permiso de escritura.
- Editar una migración de `migrations/` que ya está en `main`, o un cambio de esquema sin su
  migración nueva.
- Datos reales en un archivo que se sube: dominios, correos, ids de D1 o KV, secretos,
  capturas con datos de personas.
- Días mal calculados: una fecha de pendiente que use el día UTC en lugar del de
  `America/Hermosillo`.

## Cómo reportar

- Cada hallazgo con archivo y línea, qué falla y con qué datos o pasos se ve.
- Primero lo grave. Si no hay nada grave, dilo en una línea.
- Como máximo cinco observaciones menores. Sin ese tope, las correcciones no terminan.

## No reportes

- Lo que ya revisan las pruebas: tipos (`probar:tipos`), Rust (`probar:rust`), web
  (`probar:web`), MCP (`npm --prefix mcp test`) e integración de la API (`probar:api`).
- Formato, orden de imports o nombres, salvo que confundan.
- El texto en español como tal: es la decisión del proyecto.
