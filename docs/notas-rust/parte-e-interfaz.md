# Notas de aprendizaje — Parte E: interfaz y pruebas de punta a punta

Conceptos que introdujo cada tarea, escritos por quien la implementó. Esta parte no es de Rust: es React, TypeScript y Playwright. Las referencias `archivo:línea` corresponden al commit de esa tarea y pueden haberse movido después.

## Tarea 21

- **Contexto de React:** `createContext` (`web/src/sesion/ProveedorSesion.tsx:34`) crea un
  "canal" por el que el proveedor comparte `yo` y sus acciones con cualquier componente de abajo,
  sin pasarlos de mano en mano; `useSesion()` (`:92`) lo lee y falla si se usa fuera del proveedor.
- **Efectos y suscripciones:** `useEffect(() => alPerderSesion(() => setYo(null)), [])`
  (`ProveedorSesion.tsx:64`) se suscribe al montar y, como `alPerderSesion` devuelve la función de
  baja, React la llama al desmontar. El cliente guarda los suscriptores en un `Set`
  (`web/src/api/cliente.ts:34`), y así no necesita importar nada de React.
- **Rutas que dependen del estado:** `Rutas` (`web/src/rutas.tsx`) devuelve un `<Routes>` distinto
  según la sesión; `<Navigate replace state={…}>` (`rutas.tsx:67`) redirige sin dejar la ruta
  vieja en el historial y lleva en `state` a dónde quería ir la persona.
- **Estado frente a referencia:** `useState` provoca un nuevo render (deshabilitar el botón),
  pero llega "tarde"; `useRef` cambia al instante sin render. Por eso el freno del doble envío es
  `if (enVuelo.current) return` (`web/src/pantallas/Entrar.tsx:38`) además del botón deshabilitado.
- **Accesibilidad por atributos:** `aria-describedby` (`web/src/componentes/Campo.tsx:37`) une el
  campo con su ayuda y su error, y `role="alert"` hace que el lector de pantalla lea el error en
  cuanto aparece; las pruebas lo verifican con `toHaveAccessibleDescription`.


## Tarea 22

- **Rutas de diseño (layout routes):** `<Route element={<Marco />}>` sin `path`
  (`web/src/rutas.tsx:55`) envuelve a sus rutas hijas; `Marco` pinta `<Outlet />` donde va la
  pantalla. Al pasar de Hoy a Nueva, React conserva el marco y solo cambia lo de dentro.
- **Actualización optimista con reversión:** `useMarcado` pinta la fila como hecha antes de
  preguntar (`web/src/pantallas/useMarcado.ts:66`) y, si la API rechaza, vuelve a poner el item
  que tenía (`:81`). Guardar el `item` anterior en una variable antes del `await` es lo que
  permite deshacer.
- **Descartar respuestas viejas:** cada carga toma un número (`useVistaHoy.ts:30`) y al volver
  solo se pinta si sigue siendo el último (`:34`). Es lo mismo que el contador de generación de
  la sesión (`ProveedorSesion.tsx:93-96`), y por eso una respuesta lenta no pisa a una más nueva.
- **Espera tras el último cambio (debounce):** el efecto de la vista previa programa la petición
  con `setTimeout` (`VistaPreviaRegla.tsx:47`) y su limpieza lo cancela (`:64`); como React
  limpia el efecto anterior en cada cambio, solo sobrevive el temporizador del último.
- **Componente controlado:** la casilla de la fila tiene `checked` desde el estado y su
  `onChange` ignora el cambio mientras guarda (`FilaActividad.tsx:64`); React devuelve el
  `input` al valor del estado, así que no hace falta deshabilitarla (y no pierde el foco).


## Tarea 23

- **Almacén externo con `useSyncExternalStore`.** `InterruptorTema.tsx:10` lee el tema de `tema.ts`, que guarda la elección y avisa a sus suscriptores. Como todos los interruptores leen la misma fuente, cambiar uno re-renderiza a los demás sin pasar estado de mano en mano.
- **Una promesa como respuesta de un diálogo.** `useConfirmacion` (`Dialogo.tsx:84`) devuelve `new Promise` y guarda su `resolver` en el estado; los botones del diálogo lo llaman. Así quien pregunta escribe `if (!(await confirmar({...}))) return;` como si fuera una función normal.
- **Devolver el foco.** Al montarse, el diálogo recuerda `document.activeElement` (`Dialogo.tsx:22`). La limpieza del efecto, que React ejecuta al desmontarlo, le devuelve el foco si sigue en el documento (`:25`).
- **Desestructurar para quitar un secreto.** `function creada({ contrasena_temporal, ...cuenta })` (`SeccionCuentas.tsx:41`) separa la temporal del resto. A la lista va `cuenta` sin ella, y la temporal solo vive en el estado del panel que la muestra.
- **Estado de navegación como mensaje entre rutas.** `navigate("/cuenta", {state:{irA:"/"}})` (`SeccionTotp.tsx:75`) cambia el estado sin cambiar de pantalla. Cuando la sesión sale del modo restringido, la ruta de la app completa lo lee y redirige a Hoy (`rutas.tsx:88`).


## Tarea 24

Una prueba de punta a punta maneja un navegador real contra la aplicación completa (Worker, base de datos e interfaz compilada) en lugar de probar piezas sueltas; por eso sirve de última red de seguridad. Playwright localiza elementos por rol y nombre accesible (`getByRole`, `getByLabel`), como los percibiría una persona o un lector de pantalla, y espera solo hasta que se cumplan las condiciones (`expect(...).toBeVisible()`), sin pausas fijas. Cada persona usa un contexto de navegador propio (sus cookies y su `X-Dev-Correo`), así dos sesiones conviven sin pisarse. El arranque (`preparacion.ts`) crea una base nueva en cada corrida y siembra solo al administrador con el mismo binario que usará producción, para que el recorrido pruebe también esa vía. Una prueba solo es confiable si la ves fallar por la razón correcta, por eso se rompió una expectativa a propósito.

