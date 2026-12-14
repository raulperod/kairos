// Service worker de Kairos: solo muestra las notificaciones push y abre su URL al tocarlas.
// JavaScript plano, sin dependencias ni caché (Vite copia `public/` tal cual). Todo pasa por
// `self` para poder probarlo en un `self` simulado (`src/notificaciones/sw.test.ts`).
"use strict";

const ICONO = "/icono-192.png";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (evento) => {
  evento.waitUntil(self.clients.claim());
});

// La carga útil es `{titulo, cuerpo, url, tag}` (`api/src/push/mensajes.rs`). Siempre se
// muestra algo: el navegador exige una notificación visible por cada push.
self.addEventListener("push", (evento) => {
  let datos = {};
  try {
    datos = (evento.data && evento.data.json()) || {};
  } catch {
    datos = {};
  }
  const texto = (valor) => (typeof valor === "string" ? valor : "");
  const opciones = {
    body: texto(datos.cuerpo),
    icon: ICONO,
    badge: ICONO,
    data: { url: texto(datos.url) || "/" },
  };
  if (texto(datos.tag)) {
    opciones.tag = datos.tag;
    // Sin `renotify`, una notificación con el mismo tag reemplaza a la anterior en silencio.
    opciones.renotify = true;
  }
  evento.waitUntil(self.registration.showNotification(texto(datos.titulo) || "Kairos", opciones));
});

/** La `url` como dirección absoluta si es del mismo origen; si falta o es ajena, la raíz. */
function destinoSeguro(url) {
  const raiz = new URL("/", self.location.origin).href;
  if (typeof url !== "string" || url === "") return raiz;
  try {
    const destino = new URL(url, self.location.origin);
    return destino.origin === self.location.origin ? destino.href : raiz;
  } catch {
    return raiz;
  }
}

self.addEventListener("notificationclick", (evento) => {
  evento.notification.close();
  const datos = evento.notification.data || {};
  const destino = destinoSeguro(datos.url);
  evento.waitUntil(
    (async () => {
      const ventanas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const propia = ventanas.find((ventana) => {
        try {
          return new URL(ventana.url).origin === self.location.origin;
        } catch {
          return false;
        }
      });
      if (!propia) {
        await self.clients.openWindow(destino);
        return;
      }
      await propia.focus();
      try {
        await propia.navigate(destino);
      } catch {
        // Una ventana que este service worker aún no controla no se puede llevar: queda enfocada.
      }
    })(),
  );
});

// El servicio de push cambió la suscripción: se rehace con la misma clave VAPID y se manda a la
// API. Si la sesión venció o no hay red, se ignora: no hay a quién mostrarle el error.
self.addEventListener("pushsubscriptionchange", (evento) => {
  const anterior = evento.oldSubscription;
  const clave = anterior && anterior.options && anterior.options.applicationServerKey;
  if (!clave) return;
  evento.waitUntil(
    (async () => {
      try {
        const nueva = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: clave });
        const { endpoint, keys } = nueva.toJSON();
        await self.fetch("/api/yo/notificaciones/suscripcion", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }),
        });
      } catch {
        // Sin sesión o sin red: la próxima vez que la persona abra Mi cuenta verá el estado real.
      }
    })(),
  );
});
