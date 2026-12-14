# Interfaz web

React + TypeScript + Vite. El Worker (`api/`) sirve el build de `web/dist` como archivos
estáticos y la API bajo `/api/*`.

```sh
npm install          # en web/ (la primera vez)
npm test             # pruebas (Vitest + Testing Library, sin servidor)
npm run build        # comprobación de tipos y build en web/dist
```

Desde la raíz: `npm run web:build`, `npm run web:dev`, `npm run probar:web` y `npm run probar`
(Rust, interfaz e integración, en serie).

## Todo en local

El Worker necesita que exista `web/dist`, así que primero se compila la interfaz una vez.
`npm run dev` necesita además `WASM_BINDGEN_BIN` y `WASM_OPT_BIN` (ver
`pruebas-api/README.md`, "Sin acceso a github.com") y las variables `ACCESS_MODO=dev` y
`CLAVE_TOTP`: en un `.dev.vars` (ver `.dev.vars.example`) o con `--var`, como hace
`pruebas-api/global-setup.ts`
(`npm run dev -- --var ACCESS_MODO:dev --var CLAVE_TOTP:<clave> --var TOTP_OBLIGATORIO_ROLES:admin`).

```sh
# Terminal 1, en la raíz: el Worker en http://127.0.0.1:8787
npm run web:build
npm run dev

# Terminal 2, en la raíz: Vite en http://localhost:5173, con /api hacia el Worker
DEV_CORREO=persona@ejemplo.mx npm run web:dev
```

En local no hay Cloudflare Access. El proxy de Vite (`vite.config.ts`, solo en desarrollo)
agrega `X-Dev-Correo` con el valor de `DEV_CORREO` y cambia el `Origin` por el del Worker.
**Sin `DEV_CORREO` la API responde 401 a todo** y no se puede entrar. El correo debe ser el
de la cuenta con que se entra.

Para tener una cuenta local hay que sembrarla en la base local de `wrangler dev`: con el
comando `crear-admin` (ver `api/`) o con un `INSERT` como los de `pruebas-api/semillas.ts`
(`npx wrangler d1 execute kairos --local --command "..."`, después de
`npm run migrar:local`).

## Estructura

- `src/api/cliente.ts`: `pedir` y `ErrorApi`. `src/api/actividades.ts`: tipos del contrato de
  series, "Hoy" y ocurrencias, y sus peticiones.
- `src/fechas.ts`: fechas `YYYY-MM-DD` en español, sin pasar por la zona horaria del navegador.
- `src/sesion/ProveedorSesion.tsx`: la sesión en memoria y `useSesion()`.
- `src/rutas.tsx`: qué pantallas existen según la sesión.
- `src/pantallas/`: una pantalla por archivo. `src/componentes/`: lo reutilizable (el marco
  con navegación es `Marco.tsx`, una ruta de diseño en `rutas.tsx`).
- `src/estilos/tokens.css`: copia exacta de `docs/maqueta/tokens.css`.
