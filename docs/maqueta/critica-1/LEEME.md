# Maqueta de la crítica del 2026-11-27, paso 4: Mi cuenta en celular

Propuesta para que Mi cuenta deje de ser una hoja interminable en el celular. Raul la aprueba antes de programarla.

## Cómo abrirla

- **Abrirla:** doble clic en `index.html`. Usa los estilos reales de la app (`web/src/estilos`) y sus fuentes (`web/node_modules/@fontsource`), así que se ve como la app. Lo nuevo está en `maqueta.css`.
- **Qué muestra:** el HTML es el de la app real (la cuenta de un jefe, en celular, con notificaciones activadas). Solo cambia la estructura.
- **Capturas:** en `capturas/`, a 375 px y en página completa:
  - "antes": la app de hoy;
  - "después": la maqueta, en claro y oscuro, más las pruebas desplegadas.

## Qué cambia

| | Antes | Después |
|---|---|---|
| Alto de la página (375 px) | 2 701 px, unas 3,3 pantallas | 2 324 px (−14 %) |
| Nombre y correo | Dos veces: arriba y otra vez abajo | Una sola vez, arriba |
| Tema y "Cerrar sesión" | Al fondo, a 2 240 px | Arriba, junto al nombre, a 190 px |
| Moverse por la página | Desplazarse a ciegas | Tres saltos arriba: Avisos · Seguridad · Sesiones |
| Pruebas de correo y notificación | Siempre abiertas, con dos botones grandes | Plegadas bajo "Pruebas", con una línea que dice para qué son |
| Contraseña | Tres campos y un botón siempre a la vista | "Cambiar contraseña" los abre; se cambia pocas veces |
| Verificación y contraseña | Dos secciones sueltas | Bajo un solo título, "Seguridad" |

## Decisiones

1. **Identidad única, con la salida a la mano.** El bloque "Sesión" de abajo desaparece. Por debajo de 1 280 px, el tema y "Cerrar sesión" van bajo el nombre; en escritorio siguen en la barra, como hoy.
2. **Saltos, no pestañas.** Los tres saltos son enlaces a anclas con la forma de los atajos de minutos (44 px de alto). Toda la página sigue a la vista y se puede recorrer completa, y la búsqueda del navegador sigue encontrando todo. Las pestañas habrían escondido secciones.
3. **Avisos no se pliega.** Es lo que más se usa desde la fase 5. Solo se pliegan las pruebas, que se usan una vez.
4. **La contraseña se abre con su botón.** Con los campos abiertos, el formulario funciona igual que hoy. Al guardar se vuelve a plegar y dice "Contraseña cambiada".
5. **Sin colores ni tipos nuevos.** Lo nuevo usa los tokens de siempre: los saltos copian a los atajos de minutos y la flecha de "Pruebas" a la de las listas.

## Preguntas para Raul

1. ¿Te sirve el orden (identidad → saltos → Avisos → Seguridad → Sesiones)?
2. ¿Plegamos también la contraseña (recomendado) o la dejamos abierta como hoy?
3. ¿Los saltos van solo en celular (recomendado: en escritorio la página cabe casi entera) o en todos los anchos?

## Aprobación (2026-11-27)

Raul aprobó la maqueta y aceptó lo recomendado en las tres preguntas:

1. El orden queda así: identidad (con el tema y "Cerrar sesión") → saltos → Avisos → Seguridad → Sesiones.
2. La contraseña se pliega tras "Cambiar contraseña".
3. Los saltos van solo en celular, por debajo de 1 280 px. En escritorio la página cabe casi entera.
