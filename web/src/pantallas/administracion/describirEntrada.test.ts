// Frases de la bitácora: una prueba por cada acción que registra la API (`api/src/bitacora.rs`,
// `ACCIONES`), con el `detalle` exacto que guarda quien la llama.
import { describe, expect, it } from "vitest";
import type { EntradaBitacora } from "../../api/auditoria";
import { describirEntrada } from "./describirEntrada";

/** Lo que manda la API cuando la entrada no menciona nada o lo mencionado ya no existe. */
const SIN_NOMBRES: EntradaBitacora["nombres"] = { equipo: null, categoria: null, cuenta: null, actividad: null, responsables: [] };
const conNombres = (n: Partial<EntradaBitacora["nombres"]>): EntradaBitacora["nombres"] => ({ ...SIN_NOMBRES, ...n });

/** Una entrada de ejemplo: Ana López (id 7) el martes 17 de noviembre de 2026. */
function entrada(parcial: Partial<EntradaBitacora>): EntradaBitacora {
  return {
    id: 100,
    creado_en: "2026-11-17T16:24:00Z",
    fecha: "2026-11-17",
    hora: "10:24",
    usuario_id: 7,
    usuario_nombre: "Ana López",
    accion: "sesion.inicio",
    entidad: "usuario",
    entidad_id: 7,
    detalle: {},
    nombres: SIN_NOMBRES,
    ...parcial,
  };
}

/** Lo que se pone en negrita, en orden. */
const negritas = (e: EntradaBitacora) =>
  describirEntrada(e)
    .marcas.filter((m) => m.forma === "quien")
    .map((m) => m.texto);

describe("describirEntrada · sesiones", () => {
  it("sesion.inicio", () => {
    const d = describirEntrada(entrada({ accion: "sesion.inicio", detalle: { segundo_factor: "totp" } }));
    expect(d.frase).toBe("Ana López inició sesión.");
    expect(d.nota).toEqual({ texto: "Con el código de verificación." });
    expect(d.atencion).toBe(false);
    expect(d.enlace).toBeUndefined();
    expect(negritas(entrada({ accion: "sesion.inicio" }))).toEqual(["Ana López"]);
  });

  it("sesion.inicio con código de recuperación o sin verificación", () => {
    expect(describirEntrada(entrada({ detalle: { segundo_factor: "recuperacion" } })).nota?.texto).toBe("Con un código de recuperación.");
    expect(describirEntrada(entrada({ detalle: { segundo_factor: "ninguno" } })).nota?.texto).toBe("Sin verificación en dos pasos.");
  });

  it("bitacora_describe_inicio_confiable_y_cierre_de_todas", () => {
    const confiable = describirEntrada(entrada({ detalle: { segundo_factor: "totp", confiable: true } }));
    expect(confiable.frase).toBe("Ana López inició sesión.");
    expect(confiable.nota).toEqual({ texto: "Con el código de verificación. En un navegador de confianza." });
    expect(describirEntrada(entrada({ detalle: { confiable: true } })).nota).toEqual({ texto: "En un navegador de confianza." });
    // Solo `true` cuenta (la API no lo anota en una sesión normal).
    expect(describirEntrada(entrada({ detalle: { segundo_factor: "ninguno", confiable: false } })).nota).toEqual({ texto: "Sin verificación en dos pasos." });

    const todas = describirEntrada(entrada({ accion: "sesion.cierre_todas", detalle: {} }));
    expect(todas.frase).toBe("Ana López cerró sesión en todos sus dispositivos.");
    expect(todas.icono).toBe("llave");
    expect(todas.atencion).toBe(false);
    expect(todas.nota).toBeUndefined();
    expect(negritas(entrada({ accion: "sesion.cierre_todas" }))).toEqual(["Ana López"]);
  });

  it("sesion.cierre", () => {
    expect(describirEntrada(entrada({ accion: "sesion.cierre" })).frase).toBe("Ana López cerró sesión.");
  });

  it("sesion.fallo de una cuenta: entrada rechazada con el motivo, en atención", () => {
    const e = entrada({ accion: "sesion.fallo", detalle: { motivo: "codigo" } });
    const d = describirEntrada(e);
    expect(d.frase).toBe("Entrada rechazada para Ana López: código de verificación incorrecto.");
    expect(d.atencion).toBe(true);
    expect(d.icono).toBe("alerta");
    expect(negritas(e)).toEqual(["Entrada rechazada", "Ana López"]);
  });

  it("sesion.fallo con motivo contrasena: neutral, porque lo escriben la entrada y Mi cuenta", () => {
    const e = entrada({ accion: "sesion.fallo", detalle: { motivo: "contrasena" } });
    const d = describirEntrada(e);
    expect(d.frase).toBe("Contraseña rechazada para Ana López.");
    expect(d.frase).not.toMatch(/Entrada/);
    expect(d.atencion).toBe(true);
    expect(d.icono).toBe("alerta");
    expect(negritas(e)).toEqual(["Contraseña rechazada", "Ana López"]);
  });

  it.each([
    ["falta_codigo", "Entrada rechazada para Ana López: faltó el código de verificación."],
    ["cuenta_inactiva", "Entrada rechazada para Ana López: la cuenta está desactivada."],
    ["cuenta_cambiada", "Entrada rechazada para Ana López: la cuenta cambió mientras entraba."],
    ["contrasena_actual", "Comprobación rechazada para Ana López: contraseña actual incorrecta."],
    ["codigo_totp", "Comprobación rechazada para Ana López: código de verificación incorrecto."],
    ["otro_motivo", "Entrada rechazada para Ana López."],
  ])("sesion.fallo con motivo %s", (motivo, frase) => {
    expect(describirEntrada(entrada({ accion: "sesion.fallo", detalle: { motivo } })).frase).toBe(frase);
  });

  it("fallo_anonimo_muestra_el_correo_de_access", () => {
    const e = entrada({ accion: "sesion.fallo", usuario_id: null, usuario_nombre: null, entidad_id: null, detalle: { motivo: "cuenta_inexistente", correo_access: "visitante@ejemplo.com" } });
    const d = describirEntrada(e);
    expect(d.frase).toBe("Entrada rechazada para un correo sin cuenta.");
    expect(d.nota).toEqual({ texto: "Correo con el que pasó el acceso de la red:", dato: "visitante@ejemplo.com" });
    expect(d.atencion).toBe(true);
    expect(negritas(e)).toEqual(["Entrada rechazada"]);
  });

  it("fallo anónimo con un correo distinto del de Access", () => {
    const d = describirEntrada(entrada({ accion: "sesion.fallo", usuario_id: null, usuario_nombre: null, detalle: { motivo: "correo_distinto_de_access", correo_access: "ana@ejemplo.com" } }));
    expect(d.frase).toBe("Entrada rechazada: el correo escrito no es el que pasó el acceso de la red.");
    expect(d.nota).toEqual({ texto: "Correo con el que pasó el acceso de la red:", dato: "ana@ejemplo.com" });
  });

  it("sesion.bloqueo: cuánto dura, sacado del instante de la entrada y de `hasta`", () => {
    const e = entrada({ accion: "sesion.bloqueo", creado_en: "2026-11-17T14:30:00Z", detalle: { hasta: "2026-11-17T14:45:00Z" } });
    const d = describirEntrada(e);
    expect(d.frase).toBe("Cuenta bloqueada 15 minutos: Ana López.");
    expect(d.atencion).toBe(true);
    expect(d.icono).toBe("candado");
    expect(negritas(e)).toEqual(["Cuenta bloqueada", "Ana López"]);
  });

  it("sesion.bloqueo sin `hasta` legible", () => {
    expect(describirEntrada(entrada({ accion: "sesion.bloqueo", detalle: {} })).frase).toBe("Cuenta bloqueada: Ana López.");
  });

  it("contrasena.cambio", () => {
    expect(describirEntrada(entrada({ accion: "contrasena.cambio" })).frase).toBe("Ana López cambió su contraseña.");
  });

  it("totp.activar", () => {
    expect(describirEntrada(entrada({ accion: "totp.activar" })).frase).toBe("Ana López activó la verificación en dos pasos.");
  });

  it("totp.desactivar", () => {
    expect(describirEntrada(entrada({ accion: "totp.desactivar" })).frase).toBe("Ana López desactivó la verificación en dos pasos.");
  });

  it("bitacora_describe_cambio_de_avisos", () => {
    // `api/src/rutas/avisos.rs`: el detalle lleva solo los nombres de los campos que cambiaron.
    const d = describirEntrada(entrada({ accion: "avisos.preferencias", detalle: { campos: ["resumen_hora", "previo_minutos"] } }));
    expect(d.frase).toBe("Ana López cambió sus avisos: hora del resumen y anticipación del aviso.");
    expect(d.icono).toBe("cuenta");
    expect(d.atencion).toBe(false);
    expect(d.enlace).toBeUndefined();
    expect(negritas(entrada({ accion: "avisos.preferencias" }))).toEqual(["Ana López"]);

    const todos = ["resumen_activo", "resumen_hora", "previo_activo", "previo_minutos", "asignacion_activo", "semanal_equipo_activo"];
    expect(describirEntrada(entrada({ accion: "avisos.preferencias", detalle: { campos: todos } })).frase).toBe(
      "Ana López cambió sus avisos: resumen del día, hora del resumen, aviso antes de una actividad, anticipación del aviso, avisos de asignación y resumen semanal.",
    );
    expect(describirEntrada(entrada({ accion: "avisos.preferencias", detalle: { campos: ["previo_activo"] } })).frase).toBe(
      "Ana López cambió sus avisos: aviso antes de una actividad.",
    );
  });

  it("avisos.preferencias con los interruptores de notificación (fase 5)", () => {
    // `campos_cambiados` pone cada `*_push` junto a su correo, en el orden de la pantalla.
    const campos = ["resumen_activo", "resumen_push", "previo_push", "asignacion_push", "semanal_push"];
    expect(describirEntrada(entrada({ accion: "avisos.preferencias", detalle: { campos } })).frase).toBe(
      "Ana López cambió sus avisos: resumen del día, resumen del día por notificación, aviso antes de una actividad por notificación, avisos de asignación por notificación y resumen semanal por notificación.",
    );
  });

  it("avisos.preferencias sin campos legibles: la frase sin la lista", () => {
    expect(describirEntrada(entrada({ accion: "avisos.preferencias", detalle: {} })).frase).toBe("Ana López cambió sus avisos.");
    expect(describirEntrada(entrada({ accion: "avisos.preferencias", detalle: { campos: [3, null] } })).frase).toBe("Ana López cambió sus avisos.");
  });
});

/** Raúl Pérez (administrador, id 1) actuando sobre una cuenta o un equipo. */
const RAUL = { usuario_id: 1, usuario_nombre: "Raúl Pérez" };

describe("describirEntrada · cuentas", () => {
  it("equipo.crear", () => {
    const d = describirEntrada(entrada({ ...RAUL, accion: "equipo.crear", entidad: "equipo", entidad_id: 3, detalle: { nombre: "Ventas" } }));
    expect(d.frase).toBe("Raúl Pérez creó el equipo «Ventas».");
    expect(d.icono).toBe("cuenta");
  });

  it("equipo.editar", () => {
    expect(describirEntrada(entrada({ ...RAUL, accion: "equipo.editar", entidad: "equipo", entidad_id: 3, detalle: { nombre: "Ventas Norte" } })).frase).toBe(
      "Raúl Pérez renombró un equipo a «Ventas Norte».",
    );
  });

  it("usuario.crear", () => {
    const d = describirEntrada(
      entrada({ ...RAUL, accion: "usuario.crear", entidad_id: 9, detalle: { nombre: "Iván Ruiz", correo: "ivan@ejemplo.mx", rol: "jefe", equipo_id: 3 } }),
    );
    expect(d.frase).toBe("Raúl Pérez creó la cuenta n.º 9 de Iván Ruiz.");
    expect(d.nota).toEqual({ texto: "Papel: jefe de equipo. Equipo n.º 3." });
  });

  it("usuario.editar: cada cambio en la nota", () => {
    const d = describirEntrada(entrada({ ...RAUL, accion: "usuario.editar", entidad_id: 9, detalle: { rol: "jefe" } }));
    expect(d.frase).toBe("Raúl Pérez editó la cuenta n.º 9.");
    expect(d.nota).toEqual({ texto: "Papel: jefe de equipo." });
    const todo = describirEntrada(entrada({ ...RAUL, accion: "usuario.editar", entidad_id: 9, detalle: { nombre: "Iván R.", rol: "admin", equipo_id: null, activo: false } }));
    expect(todo.nota?.texto).toBe("Nombre: Iván R. Papel: administrador. Sin equipo. Desactivada.");
  });

  it("usuario.restablecer_contrasena", () => {
    expect(describirEntrada(entrada({ ...RAUL, accion: "usuario.restablecer_contrasena", entidad_id: 9 })).frase).toBe(
      "Raúl Pérez restableció la contraseña de la cuenta n.º 9.",
    );
  });

  it("usuario.restablecer_totp", () => {
    expect(describirEntrada(entrada({ ...RAUL, accion: "usuario.restablecer_totp", entidad_id: 9 })).frase).toBe(
      "Raúl Pérez restableció la verificación en dos pasos de la cuenta n.º 9.",
    );
  });

  it("quien actúa ya no tiene nombre: la cuenta por su número", () => {
    const d = describirEntrada(entrada({ usuario_id: 9, usuario_nombre: null, accion: "sesion.cierre" }));
    expect(d.frase).toBe("La cuenta n.º 9 cerró sesión.");
  });
});

describe("describirEntrada · actividades (series)", () => {
  const serie = (accion: string, detalle: unknown) => entrada({ accion, entidad: "serie", entidad_id: 12, detalle });

  it("serie.crear", () => {
    const d = describirEntrada(serie("serie.crear", { regla_tipo: "semanal", fecha_inicio: "2026-11-17", responsable_id: 7 }));
    expect(d.frase).toBe("Ana López creó la actividad n.º 12.");
    expect(d.enlace).toBeUndefined();
    expect(d.nota).toEqual({ texto: "Regla semanal; empieza el 17 nov." });
    expect(d.icono).toBe("tarjeta");
  });

  it("serie.crear para otra persona", () => {
    const d = describirEntrada(serie("serie.crear", { regla_tipo: "unica", fecha_inicio: "2027-01-05", responsable_id: 9 }));
    expect(d.nota?.texto).toBe("Regla única; empieza el 5 ene 2027. A cargo de: cuenta n.º 9.");
  });

  it("serie.crear no afirma la frecuencia: la API no guarda el intervalo (una quincenal también es «semanal»)", () => {
    const tipos = ["diaria", "semanal", "mensual_dia", "mensual_posicion", "anual"];
    const notas = tipos.map((regla_tipo) => describirEntrada(serie("serie.crear", { regla_tipo, fecha_inicio: "2026-11-17", responsable_id: 7 })).nota?.texto);
    expect(notas).toEqual([
      "Regla diaria; empieza el 17 nov.",
      "Regla semanal; empieza el 17 nov.",
      "Regla mensual por día del mes; empieza el 17 nov.",
      "Regla mensual por posición en el mes; empieza el 17 nov.",
      "Regla anual; empieza el 17 nov.",
    ]);
    for (const nota of notas) expect(nota).not.toMatch(/cada/i);
  });

  it("serie.editar", () => {
    const d = describirEntrada(serie("serie.editar", { campos: ["titulo", "categoria_id", "subtareas"] }));
    expect(d.frase).toBe("Ana López editó la actividad n.º 12.");
    expect(d.nota?.texto).toBe("Cambió: título, categoría, subtareas.");
    expect(d.enlace).toBeUndefined();
  });

  it("serie.cortar en sitio y partida", () => {
    expect(describirEntrada(serie("serie.cortar", { desde: "2026-11-20", serie_nueva_id: 12 })).frase).toBe("Ana López cambió la actividad n.º 12 desde el 20 nov.");
    const partida = describirEntrada(serie("serie.cortar", { desde: "2026-11-20", serie_nueva_id: 40 }));
    expect(partida.nota?.texto).toBe("Desde esa fecha sigue como una actividad nueva.");
  });

  it("serie.eliminar borrada: sin enlace", () => {
    const d = describirEntrada(serie("serie.eliminar", { resultado: "borrada", definitivo: false }));
    expect(d.frase).toBe("Ana López eliminó la actividad n.º 12.");
    expect(d.enlace).toBeUndefined();
    // Sin `definitivo` solo se borra una serie sin fechas registradas, y el borrado es real.
    expect(d.nota?.texto).toBe("Se borró porque no tenía fechas registradas.");
    expect(d.nota?.texto).not.toMatch(/historial/);
    expect(describirEntrada(serie("serie.eliminar", { resultado: "borrada", definitivo: true })).nota?.texto).toBe("Se borró para siempre, con todo lo registrado.");
  });

  it("serie.eliminar terminada: sigue existiendo", () => {
    const d = describirEntrada(serie("serie.eliminar", { resultado: "terminada", definitivo: false }));
    expect(d.frase).toBe("Ana López terminó la actividad n.º 12.");
    expect(d.enlace).toBeUndefined();
  });

  it("serie.pausar", () => {
    expect(describirEntrada(serie("serie.pausar", { desde: "2026-11-20", hasta: "2026-11-30", pausa_id: 4 })).frase).toBe(
      "Ana López pausó la actividad n.º 12 del 20 nov al 30 nov.",
    );
    expect(describirEntrada(serie("serie.pausar", { desde: "2026-11-20", hasta: null })).frase).toBe("Ana López pausó la actividad n.º 12 desde el 20 nov.");
  });

  it("serie.reanudar", () => {
    expect(describirEntrada(serie("serie.reanudar", { pausa_id: 4, desde: "2026-11-20", hasta: "2026-11-25", quitada: false })).frase).toBe(
      "Ana López reanudó la actividad n.º 12: la pausa quedó del 20 nov al 25 nov.",
    );
    expect(describirEntrada(serie("serie.reanudar", { pausa_id: 4, desde: "2026-11-20", hasta: null, quitada: true })).frase).toBe(
      "Ana López reanudó la actividad n.º 12 antes de que empezara la pausa.",
    );
  });

  it("serie.quitar_pausa", () => {
    expect(describirEntrada(serie("serie.quitar_pausa", { pausa_id: 4, desde: "2026-11-20", hasta: null })).frase).toBe(
      "Ana López quitó la pausa del 20 nov de la actividad n.º 12.",
    );
  });
});

describe("describirEntrada · subtareas de una actividad", () => {
  const subtarea = (accion: string, detalle: unknown) => entrada({ accion, entidad: "serie", entidad_id: 12, detalle });

  it.each([
    ["subtarea.agregar", { serie_id: 12, cuantas: 3 }, "Ana López agregó 3 subtareas a la actividad n.º 12."],
    ["subtarea.agregar", { serie_id: 12, cuantas: 1 }, "Ana López agregó 1 subtarea a la actividad n.º 12."],
    ["subtarea.renombrar", { serie_id: 12, subtarea_id: 3 }, "Ana López renombró una subtarea de la actividad n.º 12."],
    ["subtarea.eliminar", { serie_id: 12, subtarea_id: 3 }, "Ana López quitó una subtarea de la actividad n.º 12."],
    ["subtarea.reordenar", { serie_id: 12 }, "Ana López reordenó las subtareas de la actividad n.º 12."],
  ])("%s %j", (accion, detalle, frase) => {
    const d = describirEntrada(subtarea(accion, detalle));
    expect(d.frase).toBe(frase);
    expect(d.icono).toBe("subtareas");
  });

  it("desde una IA conectada lo dice en la nota", () => {
    expect(describirEntrada(subtarea("subtarea.reordenar", { serie_id: 12, via: "mcp" })).nota).toEqual({ texto: "Desde una IA conectada." });
  });
});

describe("describirEntrada · fechas de actividades (ocurrencias)", () => {
  const ocurrencia = (accion: string, detalle: unknown = { serie_id: 12, fecha_original: "2026-11-10" }) => entrada({ accion, entidad: "ocurrencia", entidad_id: 55, detalle });

  it("ocurrencia.completar sin nombre de la actividad: por su número y sin enlace", () => {
    const d = describirEntrada(ocurrencia("ocurrencia.completar"));
    expect(d.frase).toBe("Ana López completó la actividad n.º 12 del 10 nov.");
    expect(d.enlace).toBeUndefined();
    expect(d.marcas).toEqual([
      { texto: "Ana López", forma: "quien" },
      { texto: "10 nov", forma: "fecha" },
    ]);
  });

  it.each([
    ["ocurrencia.comentar", "Ana López comentó «Revisar alertas» del 10 nov."],
    ["ocurrencia.reabrir", "Ana López reabrió «Revisar alertas» del 10 nov."],
    ["ocurrencia.posponer", "Ana López pospuso «Revisar alertas» del 10 nov."],
    ["ocurrencia.omitir", "Ana López omitió «Revisar alertas» del 10 nov."],
    ["ocurrencia.completar", "Ana López completó «Revisar alertas» del 10 nov."],
  ])("%s con nombre: la actividad entre comillas y el enlace solo en el nombre", (accion, frase) => {
    const d = describirEntrada({ ...ocurrencia(accion), nombres: conNombres({ actividad: "Revisar alertas" }) });
    expect(d.frase).toBe(frase);
    expect(d.enlace).toBe("/actividad/12?fecha=2026-11-10");
    expect(d.marcas.filter((m) => m.forma === "enlace")).toEqual([{ texto: "Revisar alertas", forma: "enlace" }]);
  });

  it("ocurrencia.subtarea", () => {
    expect(describirEntrada(ocurrencia("ocurrencia.subtarea", { serie_id: 12, fecha_original: "2026-11-10", subtarea_id: 3, hecha: true })).frase).toBe(
      "Ana López marcó una subtarea de la actividad n.º 12 del 10 nov.",
    );
    expect(describirEntrada(ocurrencia("ocurrencia.subtarea", { serie_id: 12, fecha_original: "2026-11-10", subtarea_id: 3, hecha: false })).frase).toBe(
      "Ana López desmarcó una subtarea de la actividad n.º 12 del 10 nov.",
    );
  });

  it("una fecha de otro año lleva el año", () => {
    expect(describirEntrada(ocurrencia("ocurrencia.completar", { serie_id: 12, fecha_original: "2025-12-31" })).frase).toBe(
      "Ana López completó la actividad n.º 12 del 31 dic 2025.",
    );
  });

  it("detalle ilegible (`{}`): sin fecha, sin número y sin enlace", () => {
    const d = describirEntrada(ocurrencia("ocurrencia.completar", {}));
    expect(d.frase).toBe("Ana López completó una fecha de una actividad.");
    expect(d.enlace).toBeUndefined();
  });
});

describe("describirEntrada · categorías", () => {
  const categoria = (accion: string) => entrada({ accion, entidad: "categoria", entidad_id: 5, detalle: { equipo_id: 3 } });

  it("categoria.crear", () => {
    const d = describirEntrada(categoria("categoria.crear"));
    expect(d.frase).toBe("Ana López creó la categoría n.º 5 del equipo n.º 3.");
    expect(d.icono).toBe("etiqueta");
  });

  it("categoria.editar", () => {
    expect(describirEntrada(categoria("categoria.editar")).frase).toBe("Ana López editó la categoría n.º 5 del equipo n.º 3.");
  });

  it("categoria.eliminar", () => {
    expect(describirEntrada(categoria("categoria.eliminar")).frase).toBe("Ana López eliminó la categoría n.º 5 del equipo n.º 3.");
  });
});

describe("describirEntrada · acción desconocida", () => {
  it("accion_desconocida: «hizo un cambio» con su nombre técnico, sin enlace", () => {
    const d = describirEntrada(entrada({ accion: "serie.archivar", entidad: "serie", entidad_id: 12 }));
    expect(d.frase).toMatch(/ hizo un cambio \(serie\.archivar\)\.$/);
    expect(d.enlace).toBeUndefined();
    expect(d.atencion).toBe(false);
    expect(d.icono).toBe("info");
  });
});

describe("describirEntrada · con los nombres de hoy", () => {
  it("categoría y equipo por su nombre, entre comillas, sin enlace", () => {
    const d = describirEntrada({
      ...entrada({ accion: "categoria.crear", entidad: "categoria", entidad_id: 5, detalle: { equipo_id: 3 } }),
      nombres: conNombres({ categoria: "Redes", equipo: "Equipo Soporte" }),
    });
    expect(d.frase).toBe("Ana López creó la categoría «Redes» del equipo «Equipo Soporte».");
    expect(d.enlace).toBeUndefined();
  });

  it("lo que ya no existe vuelve a «n.º», cada cosa por su lado", () => {
    const eliminada = entrada({ accion: "categoria.eliminar", entidad: "categoria", entidad_id: 4, detalle: { equipo_id: 3 }, nombres: conNombres({ equipo: "Sistemas" }) });
    expect(describirEntrada(eliminada).frase).toBe("Ana López eliminó la categoría n.º 4 del equipo «Sistemas».");
    const sinEquipo = entrada({ accion: "categoria.editar", entidad: "categoria", entidad_id: 4, detalle: { equipo_id: 3 }, nombres: conNombres({ categoria: "Redes" }) });
    expect(describirEntrada(sinEquipo).frase).toBe("Ana López editó la categoría «Redes» del equipo n.º 3.");
  });

  it("actividad con título: «título» con el enlace solo en el nombre", () => {
    const e = entrada({ accion: "serie.editar", entidad: "serie", entidad_id: 12, detalle: { campos: ["titulo"] }, nombres: conNombres({ actividad: "Verificar respaldo nocturno" }) });
    const d = describirEntrada(e);
    expect(d.frase).toBe("Ana López editó la actividad «Verificar respaldo nocturno».");
    expect(d.enlace).toBe("/actividad/12");
    expect(d.marcas).toEqual([
      { texto: "Ana López", forma: "quien" },
      { texto: "Verificar respaldo nocturno", forma: "enlace" },
    ]);
  });

  it("actividad borrada: «n.º», sin enlace", () => {
    const d = describirEntrada(entrada({ accion: "serie.eliminar", entidad: "serie", entidad_id: 7, detalle: { resultado: "borrada", definitivo: true } }));
    expect(d.frase).toBe("Ana López eliminó la actividad n.º 7.");
    expect(d.enlace).toBeUndefined();
  });

  it("actividad terminada: sigue con nombre y enlace", () => {
    const e = entrada({ accion: "serie.eliminar", entidad: "serie", entidad_id: 12, detalle: { resultado: "terminada" }, nombres: conNombres({ actividad: "Informe" }) });
    const d = describirEntrada(e);
    expect(d.frase).toBe("Ana López terminó la actividad «Informe».");
    expect(d.enlace).toBe("/actividad/12");
  });

  it("subtarea y fecha sin día: la actividad por su nombre", () => {
    const nombres = conNombres({ actividad: "Informe" });
    const sub = entrada({ accion: "ocurrencia.subtarea", detalle: { serie_id: 12, fecha_original: "2026-11-10", hecha: true }, nombres });
    expect(describirEntrada(sub).frase).toBe("Ana López marcó una subtarea de «Informe» del 10 nov.");
    const sinFecha = entrada({ accion: "ocurrencia.completar", detalle: { serie_id: 12 }, nombres });
    expect(describirEntrada(sinFecha).frase).toBe("Ana López completó una fecha de «Informe».");
  });

  it("serie.crear: el responsable por su nombre, o por su número si ya no existe", () => {
    const base = { accion: "serie.crear", entidad: "serie", entidad_id: 12, detalle: { regla_tipo: "diaria", fecha_inicio: "2026-11-17", responsable_id: 9 } };
    expect(describirEntrada(entrada({ ...base, nombres: conNombres({ actividad: "Conciliar", cuenta: "Lucía Miembro" }) })).nota?.texto).toBe(
      "Regla diaria; empieza el 17 nov. A cargo de: Lucía Miembro.",
    );
    expect(describirEntrada(entrada({ ...base, nombres: conNombres({ actividad: "Conciliar" }) })).nota?.texto).toBe("Regla diaria; empieza el 17 nov. A cargo de: cuenta n.º 9.");
  });

  it("serie.crear con una lista: nombra a las personas (nombres.responsables), salvo si es solo quien crea", () => {
    const base = { accion: "serie.crear", entidad: "serie", entidad_id: 12 };
    const lista = entrada({ ...base, detalle: { regla_tipo: "diaria", fecha_inicio: "2026-11-17", responsables: [9, 3, 8] }, nombres: conNombres({ actividad: "Conciliar", responsables: ["Iván Soto", "Ana Ruiz", "Luis Mora"] }) });
    expect(describirEntrada(lista).nota?.texto).toBe("Regla diaria; empieza el 17 nov. A cargo de: Iván Soto, Ana Ruiz y Luis Mora.");
    const una = entrada({ ...base, detalle: { regla_tipo: "diaria", fecha_inicio: "2026-11-17", responsables: [9] }, nombres: conNombres({ responsables: ["Iván Soto"] }) });
    expect(describirEntrada(una).nota?.texto).toBe("Regla diaria; empieza el 17 nov. A cargo de: Iván Soto.");
    const propia = entrada({ ...base, detalle: { regla_tipo: "diaria", fecha_inicio: "2026-11-17", responsables: [7] }, nombres: conNombres({ responsables: ["Ana López"] }) });
    expect(describirEntrada(propia).nota?.texto).toBe("Regla diaria; empieza el 17 nov.");
    // Quien ya no existe no viene en los nombres: se cuenta aparte.
    const borrada = entrada({ ...base, detalle: { regla_tipo: "diaria", fecha_inicio: "2026-11-17", responsables: [9, 3] }, nombres: conNombres({ responsables: ["Iván Soto"] }) });
    expect(describirEntrada(borrada).nota?.texto).toBe("Regla diaria; empieza el 17 nov. A cargo de: Iván Soto y una cuenta que ya no existe.");
    const sinNinguna = entrada({ ...base, detalle: { regla_tipo: "diaria", fecha_inicio: "2026-11-17", responsables: [9] } });
    expect(describirEntrada(sinNinguna).nota?.texto).toBe("Regla diaria; empieza el 17 nov. A cargo de: cuenta n.º 9.");
  });

  it("serie.crear para el equipo entero: lo nombra por nombres.equipo", () => {
    const base = { accion: "serie.crear", entidad: "serie", entidad_id: 12, detalle: { regla_tipo: "diaria", fecha_inicio: "2026-11-17", para_equipo: true, equipo_id: 4 } };
    expect(describirEntrada(entrada({ ...base, nombres: conNombres({ equipo: "Soporte" }) })).nota?.texto).toBe("Regla diaria; empieza el 17 nov. A cargo de: todo Equipo Soporte.");
    expect(describirEntrada(entrada(base)).nota?.texto).toBe("Regla diaria; empieza el 17 nov. A cargo de: todo el equipo n.º 4.");
  });

  it("serie.cortar: dice quién la lleva desde esa fecha si cambió; la entrada vieja, como antes", () => {
    const base = { accion: "serie.cortar", entidad: "serie", entidad_id: 12 };
    const sumado = entrada({ ...base, detalle: { desde: "2026-12-03", serie_nueva_id: 40, responsables: [3, 8, 9], responsables_anteriores: [3, 9] }, nombres: conNombres({ responsables: ["Ana Ruiz", "Iván Soto", "Luis Mora"] }) });
    expect(describirEntrada(sumado).nota?.texto).toBe("Desde esa fecha sigue como una actividad nueva. A cargo de: Ana Ruiz, Iván Soto y Luis Mora.");
    const igual = entrada({ ...base, detalle: { desde: "2026-12-03", serie_nueva_id: 12, responsables: [9, 3], responsables_anteriores: [3, 9] }, nombres: conNombres({ responsables: ["Ana Ruiz", "Iván Soto"] }) });
    expect(describirEntrada(igual).nota).toBeUndefined();
    const alEquipo = entrada({ ...base, detalle: { desde: "2026-12-03", serie_nueva_id: 12, para_equipo: true, equipo_id: 4, responsables_anteriores: [3, 9] }, nombres: conNombres({ equipo: "Soporte" }) });
    expect(describirEntrada(alEquipo).nota?.texto).toBe("A cargo de: todo Equipo Soporte.");
    const deEquipo = entrada({ ...base, detalle: { desde: "2026-12-03", serie_nueva_id: 12, responsables: [3], para_equipo_anterior: true, equipo_anterior_id: 4 }, nombres: conNombres({ responsables: ["Ana Ruiz"] }) });
    expect(describirEntrada(deEquipo).nota?.texto).toBe("A cargo de: Ana Ruiz.");
    const vieja = entrada({ ...base, detalle: { desde: "2026-11-20", serie_nueva_id: 40, responsable_id: 9, responsable_anterior_id: 3 }, nombres: conNombres({ cuenta: "Iván Soto" }) });
    expect(describirEntrada(vieja).nota?.texto).toBe("Desde esa fecha sigue como una actividad nueva.");
  });

  it("cuentas: la cuenta afectada y su equipo por nombre", () => {
    const editar = entrada({
      ...RAUL,
      accion: "usuario.editar",
      entidad_id: 9,
      detalle: { rol: "jefe", equipo_id: 3 },
      nombres: conNombres({ cuenta: "Diego Robles", equipo: "Sistemas" }),
    });
    const d = describirEntrada(editar);
    expect(d.frase).toBe("Raúl Pérez editó la cuenta de Diego Robles.");
    expect(d.nota?.texto).toBe("Papel: jefe de equipo. Equipo «Sistemas».");
    const crear = entrada({ ...RAUL, accion: "usuario.crear", entidad_id: 9, detalle: { nombre: "Mario Miembro", rol: "miembro", equipo_id: 3 }, nombres: conNombres({ cuenta: "Mario Miembro", equipo: "Equipo Soporte" }) });
    expect(describirEntrada(crear).frase).toBe("Raúl Pérez creó la cuenta de Mario Miembro.");
    expect(describirEntrada(crear).nota?.texto).toBe("Papel: miembro. Equipo «Equipo Soporte».");
    const restablecer = entrada({ ...RAUL, accion: "usuario.restablecer_contrasena", entidad_id: 9, nombres: conNombres({ cuenta: "Diego Robles" }) });
    expect(describirEntrada(restablecer).frase).toBe("Raúl Pérez restableció la contraseña de Diego Robles.");
  });

  it("«Entrada rechazada» es negrita sin forma de enlace", () => {
    const rechazada = describirEntrada(entrada({ accion: "sesion.fallo", detalle: { motivo: "codigo" } }));
    expect(rechazada.atencion).toBe(true);
    expect(rechazada.enlace).toBeUndefined();
    expect(rechazada.marcas.some((m) => m.forma === "enlace")).toBe(false);
  });
});

describe("describirEntrada · consultas", () => {
  const exportacion = (detalle: Record<string, unknown>) =>
    describirEntrada(entrada({ accion: "reporte.exportar", detalle: { formato: "xlsx", de_quien: "Equipo Soporte", desde: "2026-11-01", hasta: "2026-11-30", filtros: [], filas: 42, ...detalle } }));

  it("reporte.exportar a Excel: de quién, periodo y filas", () => {
    const d = exportacion({});
    expect(d.frase).toBe("Ana López exportó a Excel «Equipo Soporte» del 1 nov al 30 nov.");
    expect(d.icono).toBe("hoja-calculo");
    expect(d.nota).toEqual({ texto: "42 filas." });
    expect(d.atencion).toBe(false);
  });

  it("reporte.exportar a PDF de sus propias actividades, con filtros", () => {
    const d = exportacion({ formato: "pdf", de_quien: "Mis actividades", filtros: ["Texto: revisión", "Estado: tarde"], filas: 1 });
    expect(d.frase).toBe("Ana López exportó a PDF sus actividades del 1 nov al 30 nov.");
    expect(d.icono).toBe("documento");
    expect(d.nota).toEqual({ texto: "Texto: revisión, Estado: tarde. 1 fila." });
  });

  it("auditoria.ver: periodo consultado", () => {
    const d = describirEntrada(entrada({ accion: "auditoria.ver", detalle: { desde: "2026-11-01", hasta: "2026-11-30" } }));
    expect(d.frase).toBe("Ana López consultó la bitácora del 1 nov al 30 nov.");
    expect(d.icono).toBe("buscar");
    expect(d.nota).toBeUndefined();
  });

  it("auditoria.ver con tipo y cuenta filtrados", () => {
    const d = describirEntrada(entrada({ accion: "auditoria.ver", detalle: { desde: "2026-11-01", hasta: "2026-11-30", grupo: "sesiones", usuario_id: 9 } }));
    expect(d.nota).toEqual({ texto: "Tipo: Sesiones. Cuenta n.º 9." });
  });
});

describe("describirEntrada · conexiones de IA", () => {
  const conexion = (accion: string, detalle: Record<string, unknown>) => describirEntrada(entrada({ accion, entidad: "conexion", entidad_id: 4, detalle }));

  it("mcp.autorizar con lectura y escritura", () => {
    const d = conexion("mcp.autorizar", { conexion_id: 4, cliente_nombre: "Claude", scopes: ["pendientes:leer", "pendientes:escribir"] });
    expect(d.frase).toBe("Ana López conectó «Claude» con lectura y escritura.");
    expect(d.icono).toBe("llave");
    expect(d.atencion).toBe(false);
    expect(d.enlace).toBeUndefined();
    expect(d.nota).toBeUndefined();
  });

  it("mcp.autorizar con solo lectura", () => {
    expect(conexion("mcp.autorizar", { conexion_id: 4, cliente_nombre: "Claude", scopes: ["pendientes:leer"] }).frase).toBe("Ana López conectó «Claude» con solo lectura.");
  });

  it("mcp.revocar", () => {
    const d = conexion("mcp.revocar", { conexion_id: 4, cliente_nombre: "Claude" });
    expect(d.frase).toBe("Ana López revocó «Claude».");
    expect(d.icono).toBe("llave");
  });

  it("sin nombre de la app en el detalle: su número", () => {
    expect(conexion("mcp.autorizar", {}).frase).toBe("Ana López conectó la app n.º 4.");
    expect(conexion("mcp.revocar", {}).frase).toBe("Ana López revocó la app n.º 4.");
  });

  it("una escritura hecha desde una IA conectada lo dice en la nota", () => {
    const d = describirEntrada(
      entrada({ accion: "serie.crear", entidad: "serie", entidad_id: 12, detalle: { regla_tipo: "unica", fecha_inicio: "2026-11-18", responsables: [7], via: "mcp", conexion_id: 4 } }),
    );
    expect(d.nota).toEqual({ texto: "Regla única; empieza el 18 nov. Desde una IA conectada." });
    const completar = describirEntrada(entrada({ accion: "ocurrencia.completar", entidad: "ocurrencia", entidad_id: 3, detalle: { serie_id: 12, fecha_original: "2026-11-17", via: "mcp", conexion_id: 4 } }));
    expect(completar.nota).toEqual({ texto: "Desde una IA conectada." });
  });
});

describe("describirEntrada · ausencias", () => {
  // El detalle exacto de `api/src/rutas/ausencias.rs`: `{usuario_id, desde, hasta}` y, al
  // registrar, aprobar o cambiar las suplencias, `suplencias`, `cubiertas` y `pausadas`.
  const periodo = { usuario_id: 9, desde: "2026-12-05", hasta: "2026-12-16" };
  const suplencias = { suplencias: [{ serie_id: 12, suplente_id: 7 }], cubiertas: 3, pausadas: 8 };
  const ausencia = (accion: string, detalle: Record<string, unknown>, extra: Partial<EntradaBitacora> = {}) =>
    describirEntrada(entrada({ accion, entidad: "ausencia", entidad_id: 21, detalle, nombres: conNombres({ cuenta: "Laura Méndez" }), ...extra }));

  it("ausencia.solicitar", () => {
    const d = ausencia("ausencia.solicitar", periodo, { usuario_id: 9, usuario_nombre: "Laura Méndez" });
    expect(d.frase).toBe("Laura Méndez pidió ausencia del 5 dic al 16 dic.");
    expect(d.icono).toBe("calendario");
    expect(d.marcas).toEqual([
      { texto: "Laura Méndez", forma: "quien" },
      { texto: "5 dic", forma: "fecha" },
      { texto: "16 dic", forma: "fecha" },
    ]);
    expect(d.enlace).toBeUndefined();
    expect(d.nota).toBeUndefined();
  });

  it("ausencia.registrar", () => {
    const d = ausencia("ausencia.registrar", { ...periodo, ...suplencias });
    expect(d.frase).toBe("Ana López registró la ausencia de Laura Méndez del 5 dic al 16 dic (3 cubiertas, 8 pausadas).");
    expect(d.icono).toBe("calendario");
  });

  it("ausencia.aprobar", () => {
    const d = ausencia("ausencia.aprobar", { ...periodo, ...suplencias });
    expect(d.frase).toBe("Ana López aprobó la ausencia de Laura Méndez del 5 dic al 16 dic (3 cubiertas, 8 pausadas).");
    expect(negritas(entrada({ accion: "ausencia.aprobar", entidad: "ausencia", detalle: periodo }))).toEqual(["Ana López"]);
    // En singular, y sin la cuenta (ya no existe): su número.
    const una = ausencia("ausencia.aprobar", { ...periodo, suplencias: [], cubiertas: 1, pausadas: 1 }, { nombres: SIN_NOMBRES });
    expect(una.frase).toBe("Ana López aprobó la ausencia de la cuenta n.º 9 del 5 dic al 16 dic (1 cubierta, 1 pausada).");
  });

  it("ausencia.rechazar", () => {
    const d = ausencia("ausencia.rechazar", periodo);
    expect(d.frase).toBe("Ana López rechazó la ausencia de Laura Méndez del 5 dic al 16 dic.");
    expect(d.atencion).toBe(false);
  });

  it("ausencia.editar con suplencias: las cambió", () => {
    const d = ausencia("ausencia.editar", { ...periodo, ...suplencias });
    expect(d.frase).toBe("Ana López cambió las suplencias de la ausencia de Laura Méndez del 5 dic al 16 dic (3 cubiertas, 8 pausadas).");
  });

  it("ausencia.editar sin suplencias: fechas o nota", () => {
    const d = ausencia("ausencia.editar", periodo);
    expect(d.frase).toBe("Ana López editó la ausencia de Laura Méndez: queda del 5 dic al 16 dic.");
  });

  it("ausencia.cancelar antes de terminar: cancelada, o acortada a ayer si ya había empezado", () => {
    // La entrada es del 17 nov; una que aún no termina conserva su periodo.
    expect(ausencia("ausencia.cancelar", periodo).frase).toBe("Ana López canceló la ausencia de Laura Méndez del 5 dic al 16 dic.");
    const empezada = ausencia("ausencia.cancelar", { usuario_id: 9, desde: "2026-11-10", hasta: "2026-11-16" });
    expect(empezada.frase).toBe("Ana López acortó la ausencia de Laura Méndez: queda del 10 nov al 16 nov.");
  });

  it("ausencia.retirar", () => {
    const d = ausencia("ausencia.retirar", periodo, { usuario_id: 9, usuario_nombre: "Laura Méndez" });
    expect(d.frase).toBe("Laura Méndez retiró su solicitud de ausencia del 5 dic al 16 dic.");
    expect(d.icono).toBe("calendario");
  });
});

describe("describirEntrada · respaldo", () => {
  it("bitacora_describe_respaldo_descargar: el tamaño en MB o KB con un decimal y las filas con espacio de miles", () => {
    const base = { accion: "respaldo.descargar", entidad: "respaldo", entidad_id: null, usuario_id: 1, usuario_nombre: "Raúl Pérez" };
    const d = describirEntrada(entrada({ ...base, detalle: { bytes: 1_258_291, filas: 4318 } }));
    expect(d.frase).toBe("Raúl Pérez bajó un respaldo (1.2\u00a0MB, 4\u00a0318 filas).");
    expect(negritas(entrada({ ...base, detalle: { bytes: 1, filas: 1 } }))).toEqual(["Raúl Pérez"]);
    expect(describirEntrada(entrada({ ...base, detalle: { bytes: 5_120, filas: 1 } })).frase).toBe("Raúl Pérez bajó un respaldo (5.0\u00a0KB, 1 fila).");
    // Sin los números (detalle ilegible), la frase sin paréntesis.
    expect(describirEntrada(entrada({ ...base, detalle: {} })).frase).toBe("Raúl Pérez bajó un respaldo.");
    expect(d.atencion).toBe(false);
  });
});

describe("describirEntrada · festivos", () => {
  const base = { entidad: "festivo", entidad_id: null, usuario_id: 1, usuario_nombre: "Raúl Pérez" };
  const frase = (accion: string, detalle: unknown) => describirEntrada(entrada({ ...base, accion, detalle })).frase;

  it("agregar, renombrar (con el nombre anterior) y quitar, con la fecha", () => {
    const navidad = { fecha: "2027-12-25", nombre: "Navidad" };
    expect(frase("festivo.agregar", navidad)).toBe("Raúl Pérez agregó el festivo Navidad (25 dic 2027).");
    expect(frase("festivo.renombrar", { ...navidad, antes: "Nochebuena" })).toBe("Raúl Pérez cambió el nombre del festivo Nochebuena a Navidad (25 dic 2027).");
    expect(frase("festivo.quitar", navidad)).toBe("Raúl Pérez quitó el festivo Navidad (25 dic 2027).");
  });

  it("sin detalle legible sigue diciendo qué se hizo", () => {
    expect(frase("festivo.agregar", {})).toBe("Raúl Pérez agregó un festivo.");
    expect(frase("festivo.renombrar", {})).toBe("Raúl Pérez cambió el nombre de un festivo.");
    expect(frase("festivo.quitar", {})).toBe("Raúl Pérez quitó un festivo.");
  });
});
