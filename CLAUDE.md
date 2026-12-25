# Kairos: notas para Claude Code

Lo que hace el producto, la arquitectura y los comandos están en `README.md`. Aquí va solo lo
que no se ve en el código.

## Pruebas

Antes de dar algo por terminado, corre lo que toque a tu cambio. La verificación completa es:

```sh
npm run probar:tipos
npm run probar:rust
npm run probar:web
npm --prefix mcp test
npm run probar:api
```

- `npm run probar` no incluye `npm --prefix mcp test`, pero sí `probar:e2e`, que necesita
  Microsoft Edge. Por eso la lista de arriba va comando por comando.
- `probar:api` tarda unos 25 minutos: córrelo en segundo plano. Levanta `wrangler dev` en el
  puerto 8799 y falla si el puerto está ocupado, así que no corras dos a la vez.
- Tiene un fallo intermitente conocido: `ECONNRESET` en `categorias.test.ts`. Si es el único
  fallo, repite ese archivo antes de buscar la causa en tu cambio.
- La primera compilación a wasm tarda varios minutos y necesita `worker-build` en el `PATH`.

## Producción y datos

Los datos de producción son reales y sensibles: pendientes de trabajo de personas reales, en
D1 de Cloudflare. Lo local (`.wrangler/`) es de pruebas.

- `wrangler.produccion.toml` y `mcp/wrangler.produccion.toml` tienen los dominios e
  identificadores reales. Git los ignora y no se suben nunca, porque el repositorio es público.
- Despliegues (`npm run desplegar`, `npm run desplegar:mcp`) y migraciones remotas
  (`npm run migrar:remoto`) solo cuando Raul lo pida. Las reglas de `.claude/settings.json`
  los bloquean: él los corre.
- No pongas en archivos que se suben dominios, correos, ids de D1 o KV ni capturas con datos
  reales. Para ejemplos usa `kairos.example.com` y los ids en ceros de las plantillas.

## Git

- `main` está publicada en GitHub (`origin`). Hay ramas locales viejas (fases, críticas) y una
  `historial-privado` con el historial anterior a la publicación, que no debe subirse. Sube solo la rama que se pida, por nombre;
  nunca `git push --all` ni `--mirror`.
- Push y unión a `main` solo cuando Raul lo pida.
- Commits en español con prefijo de tipo y área: `feat(api): ...`, `fix(mcp): ...`,
  `docs: ...`, `chore: ...`.

## Migraciones

Van numeradas en `migrations/` (`0012_indice_auditoria_accion.sql` es la última al escribir
esto). No edites una que ya esté en `main`: ya corrió en producción y D1 no la vuelve a aplicar.
Un cambio de esquema es siempre un archivo nuevo, y se aplica en producción antes de desplegar el
Worker que lo usa.

## Convenciones

- Interfaz, mensajes de la API, herramientas del MCP, documentación y commits en español de
  México.
- Las fechas de los pendientes son días locales de `America/Hermosillo` (UTC-7, sin horario de
  verano). Convertir con el día UTC es el error más común: las pruebas de Rust tienen casos
  cerca de la medianoche.
- Cada pendiente se identifica por `actividad_id` y, en las ocurrencias, por su fecha.

## Notas de trabajo

- `docs/superpowers/specs/` (en git): la especificación de cada fase.
- `docs/superpowers/plans/` (solo local, git lo ignora): planes, decisiones y pendientes de
  cada fase, con las pruebas a mano que faltan. Léelos cuando retomes una fase. No copies su
  contenido a archivos que se suben: traen detalles del despliegue.
- `docs/notas-rust/`: los conceptos de Rust que introdujo cada tarea.
