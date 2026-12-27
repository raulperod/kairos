//! Pruebas de las plantillas de correo, con los datos de la maqueta aprobada.

use super::plantillas::*;
use crate::actividades::avisos::{
    AusenciaSemana, AvisoActividad, LineaAtencion, LineaAtrasada, LineaHoy, LineaPersona,
    MotivoAtencion, ResumenDia, SemanalEquipo, resumen_dia,
};
use crate::actividades::vista::{Hoy, Item, SituacionItem, SubtareaItem};
use crate::actividades::{ACargo, ResponsableSerie};
use crate::avisos::preferencias::Preferencias;
use crate::permisos::Rol;
use chrono::{NaiveDate, NaiveTime};

const BASE: &str = "https://kairos.example.com";

fn f(texto: &str) -> NaiveDate {
    NaiveDate::parse_from_str(texto, "%Y-%m-%d").expect("fecha de prueba inválida")
}

fn hora(h: u32, m: u32) -> NaiveTime {
    NaiveTime::from_hms_opt(h, m, 0).expect("hora de prueba inválida")
}

fn atrasada(serie_id: i64, titulo: &str, fecha: &str) -> LineaAtrasada {
    LineaAtrasada {
        serie_id,
        titulo: titulo.to_string(),
        fecha: f(fecha),
        cubre_a: None,
    }
}

fn de_hoy(serie_id: i64, titulo: &str, hora: Option<&str>) -> LineaHoy {
    LineaHoy {
        serie_id,
        titulo: titulo.to_string(),
        hora: hora.map(str::to_string),
        atraso: None,
        vence: None,
        cubre_a: None,
    }
}

/// El resumen de Iván en la maqueta: martes 17 nov, 2 atrasadas y 4 para hoy.
fn resumen_ivan() -> ResumenDia {
    ResumenDia {
        fecha: f("2026-11-17"),
        atrasadas: vec![
            atrasada(1, "Revisar licencias de antivirus", "2026-11-13"),
            atrasada(2, "Inventario de equipo de cómputo", "2026-11-16"),
        ],
        hoy: vec![
            de_hoy(3, "Verificar respaldo nocturno", Some("08:00")),
            de_hoy(4, "Revisar correo de alertas", Some("10:30")),
            de_hoy(5, "Actualizar inventario de consumibles", None),
            de_hoy(6, "Preparar reporte mensual de soporte", None),
        ],
    }
}

fn aviso(
    titulo: &str,
    fecha: &str,
    hora: Option<&str>,
    repeticion: &'static str,
) -> AvisoActividad {
    AvisoActividad {
        serie_id: 12,
        titulo: titulo.to_string(),
        fecha: f(fecha),
        original: f(fecha),
        hora: hora.map(str::to_string),
        repeticion,
    }
}

fn persona(nombre: &str, porcentaje: Option<f64>, sin_resolver: u32) -> LineaPersona {
    LineaPersona {
        nombre: nombre.to_string(),
        porcentaje,
        sin_resolver,
    }
}

fn atencion(titulo: &str, responsable: &str, motivo: MotivoAtencion) -> LineaAtencion {
    LineaAtencion {
        serie_id: 1,
        titulo: titulo.to_string(),
        responsable: responsable.to_string(),
        motivo,
    }
}

fn sistemas() -> SemanalEquipo {
    SemanalEquipo {
        equipo_id: 1,
        equipo_nombre: "Equipo Sistemas".to_string(),
        desde: f("2026-11-09"),
        hasta: f("2026-11-15"),
        porcentaje: Some(89.2),
        porcentaje_anterior: Some(84.0),
        personas: vec![
            persona("Iván Ruiz", Some(78.0), 4),
            persona("Jorge Salas", Some(85.0), 2),
            persona("Andrés Valdez", Some(91.0), 0),
            persona("Paola Encinas", Some(95.0), 0),
        ],
        atencion: vec![
            atencion(
                "Revisar licencias de antivirus",
                "Iván Ruiz",
                MotivoAtencion::SinResolverDesde(f("2026-11-10")),
            ),
            atencion(
                "Inventario de equipo de cómputo",
                "Iván Ruiz",
                MotivoAtencion::SinResolverDesde(f("2026-11-12")),
            ),
            atencion(
                "Respaldo semanal del servidor",
                "Jorge Salas",
                MotivoAtencion::Omitida(2),
            ),
            atencion(
                "Conciliar accesos de usuarios",
                "Paola Encinas",
                MotivoAtencion::Tarde(3),
            ),
        ],
        ausencias: Vec::new(),
    }
}

fn soporte() -> SemanalEquipo {
    SemanalEquipo {
        equipo_id: 2,
        equipo_nombre: "Equipo Soporte".to_string(),
        desde: f("2026-11-09"),
        hasta: f("2026-11-15"),
        porcentaje: Some(81.0),
        porcentaje_anterior: Some(83.0),
        personas: vec![
            persona("Lucía Ortega", Some(70.0), 3),
            persona("Ramón Ibarra", Some(88.0), 1),
            persona("Sofía Navarro", None, 0),
        ],
        atencion: vec![
            atencion(
                "Atender tickets pendientes",
                "Lucía Ortega",
                MotivoAtencion::SinResolverDesde(f("2026-11-09")),
            ),
            atencion(
                "Revisar impresoras del piso 2",
                "Ramón Ibarra",
                MotivoAtencion::SinResolverDesde(f("2026-11-13")),
            ),
            atencion(
                "Reporte de satisfacción",
                "Lucía Ortega",
                MotivoAtencion::Omitida(1),
            ),
        ],
        ausencias: Vec::new(),
    }
}

/// Las preferencias de Andrés (jefe) en la maqueta: todo menos el previo.
fn preferencias_andres() -> Preferencias {
    Preferencias {
        resumen_activo: true,
        resumen_hora: hora(7, 30),
        previo_activo: false,
        previo_minutos: 15,
        asignacion_activo: true,
        semanal_equipo_activo: true,
        notificaciones: Default::default(),
    }
}

// ---------------------------------------------------------------- Escapar

#[test]
fn escapar_los_cinco_caracteres() {
    assert_eq!(
        escapar(r#"a & b < c > d "e" 'f'"#),
        "a &amp; b &lt; c &gt; d &quot;e&quot; &#x27;f&#x27;"
    );
    assert_eq!(escapar("Iván 🚀"), "Iván 🚀");
}

// ---------------------------------------------------------------- Resumen

#[test]
fn resumen_con_el_asunto_y_contenido_de_la_maqueta() {
    let c = resumen(&resumen_ivan(), hora(7, 30), BASE);
    assert_eq!(
        c.asunto,
        "Kairos · Tu día — martes 17 nov: 2 atrasadas, 4 para hoy"
    );
    assert!(
        c.html
            .contains("<title>Kairos · Tu día — martes 17 nov: 2 atrasadas, 4 para hoy</title>")
    );
    assert!(c.html.contains(
        "2 atrasadas y 4 para hoy. Lo primero, a las 08:00: Verificar respaldo nocturno."
    ));
    assert!(c.html.contains(">mar 17 nov</td>"));
    assert!(
        c.html.contains(
            "Traes <strong>2 atrasadas</strong> y <strong>4 pendientes</strong> para hoy."
        )
    );
    assert!(c.html.contains(">Atrasadas · 2</td>"));
    assert!(c.html.contains(">desde<br>vie 13</td>"));
    assert!(c.html.contains(">desde<br>lun 16</td>"));
    assert!(c.html.contains(">Hoy · 4</td>"));
    assert!(c.html.contains(">08:00</td>"));
    assert!(c.html.contains(">&nbsp;</td>"));
    assert!(
        c.html
            .contains("Te llega porque tienes el resumen del día a las 07:30.")
    );
    assert_eq!(
        c.texto,
        "Kairos · martes 17 nov

Traes 2 atrasadas y 4 pendientes para hoy.

ATRASADAS (2)
  · Revisar licencias de antivirus — desde el viernes
  · Inventario de equipo de cómputo — desde ayer

HOY (4)
  08:00  Verificar respaldo nocturno
  10:30  Revisar correo de alertas
         Actualizar inventario de consumibles
         Preparar reporte mensual de soporte

Abrir Kairos: https://kairos.example.com/

--
Te llega porque tienes el resumen del día a las 07:30.
Cambiar mis avisos: https://kairos.example.com/cuenta#avisos
"
    );
}

#[test]
fn asunto_del_resumen_segun_lo_que_trae() {
    let completo = resumen_ivan();
    let sin_atrasadas = ResumenDia {
        atrasadas: vec![],
        ..completo.clone()
    };
    let solo_atrasadas = ResumenDia {
        hoy: vec![],
        ..completo.clone()
    };
    let singulares = ResumenDia {
        atrasadas: completo.atrasadas[..1].to_vec(),
        hoy: completo.hoy[..1].to_vec(),
        ..completo.clone()
    };
    let asunto = |r: &ResumenDia| resumen(r, hora(7, 30), BASE).asunto;
    assert_eq!(
        asunto(&completo),
        "Kairos · Tu día — martes 17 nov: 2 atrasadas, 4 para hoy"
    );
    assert_eq!(
        asunto(&sin_atrasadas),
        "Kairos · Tu día — martes 17 nov: 4 para hoy"
    );
    assert_eq!(
        asunto(&solo_atrasadas),
        "Kairos · Tu día — martes 17 nov: 2 atrasadas"
    );
    assert_eq!(
        asunto(&singulares),
        "Kairos · Tu día — martes 17 nov: 1 atrasada, 1 para hoy"
    );
    // Sin atrasadas no va su grupo; sin nada con hora, el texto previo no dice "Lo primero".
    let sin_hora = ResumenDia {
        atrasadas: vec![],
        hoy: completo.hoy[2..].to_vec(),
        ..completo.clone()
    };
    let c = resumen(&sin_hora, hora(8, 15), BASE);
    assert!(!c.html.contains("Atrasadas · "));
    assert!(!c.texto.contains("ATRASADAS"));
    assert!(!c.html.contains("Lo primero"));
    assert!(c.html.contains(">2 para hoy.&#8199;"));
    assert!(c.texto.contains("Traes 2 pendientes para hoy."));
    assert!(c.texto.contains("a las 08:15."));
}

#[test]
fn resumen_marca_la_linea_de_hoy_con_su_atraso() {
    let mut r = resumen_ivan();
    r.hoy[0].atraso = Some((f("2026-11-12"), 3));
    let correo = resumen(&r, hora(7, 30), BASE);
    let frase = "Verificar respaldo nocturno · atrasada desde jue 12 nov · 3 fechas sin hacer";
    assert!(correo.texto.contains(frase));
    assert!(correo.html.contains(frase));
    // Con una sola fecha, en singular.
    r.hoy[0].atraso = Some((f("2026-11-12"), 1));
    let uno = resumen(&r, hora(7, 30), BASE);
    assert!(uno.texto.contains("· 1 fecha sin hacer"));
    assert!(uno.html.contains("· 1 fecha sin hacer"));
    // Sin atraso la línea no lo dice.
    let sin = resumen(&resumen_ivan(), hora(7, 30), BASE);
    assert!(!sin.texto.contains("atrasada desde jue"));
    assert!(!sin.html.contains("Verificar respaldo nocturno · atrasada"));
}

#[test]
fn resumen_dice_desde_cuando_en_el_texto_plano() {
    let r = ResumenDia {
        fecha: f("2026-11-17"),
        atrasadas: vec![
            atrasada(1, "Vieja", "2026-11-02"),
            atrasada(2, "De hace seis días", "2026-11-11"),
            atrasada(3, "De hace siete días", "2026-11-10"),
        ],
        hoy: vec![],
    };
    let c = resumen(&r, hora(7, 30), BASE);
    assert!(c.texto.contains("  · Vieja — desde el 2 nov\n"));
    assert!(
        c.texto
            .contains("  · De hace seis días — desde el miércoles\n")
    );
    assert!(
        c.texto
            .contains("  · De hace siete días — desde el 10 nov\n")
    );
    assert!(c.html.contains(">desde<br>lun 2</td>"));
    assert!(c.texto.contains("Traes 3 atrasadas."));
}

// ---------------------------------------------------------------- Asignación

#[test]
fn asignacion_con_el_asunto_y_contenido_de_la_maqueta() {
    let a = aviso(
        "Conciliar accesos de usuarios",
        "2026-11-23",
        Some("09:00"),
        "Semanal",
    );
    let c = asignacion(&a, "Andrés Valdez", BASE);
    assert_eq!(
        c.asunto,
        "Kairos · Andrés Valdez te asignó «Conciliar accesos de usuarios»"
    );
    assert!(c.html.contains(">lun 23 nov</td>"));
    assert!(
        c.html
            .contains("Empieza el lunes 23 de noviembre a las 09:00 y se repite cada semana.")
    );
    assert!(
        c.html
            .contains("<strong>Andrés Valdez</strong> te dejó una actividad a tu cargo.")
    );
    assert!(c.html.contains(">lun 23 nov · 09:00</td>"));
    assert!(c.html.contains(">Semanal</td>"));
    assert!(
        c.html
            .contains("href=\"https://kairos.example.com/actividad/12?fecha=2026-11-23\"")
    );
    assert!(c.html.contains(">Ver la actividad</a>"));
    assert_eq!(
        c.texto,
        "Kairos · lun 23 nov

Andrés Valdez te dejó una actividad a tu cargo.

  Conciliar accesos de usuarios
  Empieza:      lun 23 nov · 09:00
  Se repite:    Semanal
  Te la asignó: Andrés Valdez

Ver la actividad: https://kairos.example.com/actividad/12?fecha=2026-11-23

--
Te llega porque tienes activados los avisos de asignación.
Cambiar mis avisos: https://kairos.example.com/cuenta#avisos
"
    );
}

// ---------------------------------------------------------------- Previo

#[test]
fn previo_con_el_asunto_y_contenido_de_la_maqueta() {
    let a = aviso(
        "Verificar respaldo nocturno",
        "2026-11-17",
        Some("08:00"),
        "Diaria",
    );
    let c = previo(&a, 15, false, BASE);
    assert_eq!(
        c.asunto,
        "Kairos · A las 08:00: Verificar respaldo nocturno"
    );
    assert!(c.html.contains(">mar 17 nov</td>"));
    assert!(c.html.contains("En 15 minutos. Se repite a diario."));
    assert!(c.html.contains("En 15 minutos, a las <strong style="));
    assert!(c.html.contains(">08:00</strong>, te toca:"));
    assert!(
        c.html.contains(
            "Te llega porque pediste un aviso 15 minutos antes de cada actividad con hora."
        )
    );
    assert_eq!(
        c.texto,
        "Kairos · mar 17 nov

En 15 minutos, a las 08:00, te toca:

  08:00  Verificar respaldo nocturno (Diaria)

Abrir Kairos: https://kairos.example.com/

--
Te llega porque pediste un aviso 15 minutos antes de cada actividad con hora.
Cambiar mis avisos: https://kairos.example.com/cuenta#avisos
"
    );
}

#[test]
fn previo_de_hoy_lleva_la_pestana_hoy() {
    let a = aviso("Respaldo", "2026-11-17", Some("08:00"), "Diaria");
    let c = previo(&a, 15, false, BASE);
    assert!(c.html.contains(">Hoy</td>"));
    assert!(!c.html.contains(">Mañana</td>"));
}

#[test]
fn previo_de_madrugada_lleva_la_pestana_manana() {
    // Pasada a las 23:55 del 17 para la actividad de las 00:10 del 18.
    let a = aviso("Cierre de turno", "2026-11-18", Some("00:10"), "Diaria");
    let c = previo(&a, 15, true, BASE);
    assert_eq!(c.asunto, "Kairos · A las 00:10: Cierre de turno");
    assert!(c.html.contains(">Mañana</td>"));
    assert!(!c.html.contains(">Hoy</td>"));
    assert!(c.html.contains(">mié 18 nov</td>"));
    assert!(c.texto.contains("En 15 minutos, a las 00:10, te toca:"));
}

#[test]
fn previo_sin_hora_no_entra_en_panico() {
    let a = aviso("Sin hora", "2026-11-17", None, "Una vez");
    let c = previo(&a, 30, false, BASE);
    assert_eq!(c.asunto, "Kairos · En 30 min: Sin hora");
    assert!(c.texto.contains("En 30 minutos te toca:"));
}

// ---------------------------------------------------------------- Semanal

#[test]
fn semanal_de_un_equipo_con_el_asunto_y_contenido_de_la_maqueta() {
    let c = semanal(&[sistemas()], BASE);
    assert_eq!(
        c.asunto,
        "Kairos · Equipo Sistemas — semana del 9 al 15 nov"
    );
    assert!(c.html.contains(">lun 16 nov</td>"));
    assert!(c.html.contains(
        "El equipo cumplió el 89 %, 5 puntos más que la semana anterior. 4 actividades necesitan atención."
    ));
    assert!(c.html.contains(
        "El equipo cumplió el <strong>89 %</strong>, 5 puntos más que la semana anterior (84 %)."
    ));
    assert!(
        c.html
            .contains("<span style=\"color:#7f4c00;font-weight:700;\">4 atrasadas</span>")
    );
    assert!(
        c.html
            .contains("<span style=\"color:#4f5d57;\">al día</span>")
    );
    assert!(c.html.contains(">Necesitan atención · 4</td>"));
    assert!(c.html.contains("Jorge Salas · omitida 2 veces"));
    assert!(c.html.contains("Paola Encinas · terminada tarde 3 veces"));
    assert!(c.html.contains("resumen semanal del equipo."));
    assert_eq!(
        c.texto,
        "Kairos · lun 16 nov
Semana del lun 9 al dom 15 nov

Equipo Sistemas
Cumplimiento 89 % (semana anterior 84 %)

POR PERSONA, DE PEOR A MEJOR
  Iván Ruiz             78 %   4 atrasadas
  Jorge Salas           85 %   2 atrasadas
  Andrés Valdez         91 %
  Paola Encinas         95 %

NECESITAN ATENCIÓN (4)
  · Revisar licencias de antivirus (Iván Ruiz) — atrasada desde el mar 10 nov
  · Inventario de equipo de cómputo (Iván Ruiz) — atrasada desde el jue 12 nov
  · Respaldo semanal del servidor (Jorge Salas) — omitida 2 veces
  · Conciliar accesos de usuarios (Paola Encinas) — terminada tarde 3 veces

Ver estadísticas: https://kairos.example.com/seguimiento/estadisticas?desde=2026-11-09&hasta=2026-11-15

--
Te llega cada lunes porque tienes activado el resumen semanal del equipo.
Cambiar mis avisos: https://kairos.example.com/cuenta#avisos
"
    );
}

#[test]
fn semanal_de_varios_equipos_lleva_indice() {
    let c = semanal(&[sistemas(), soporte()], BASE);
    assert_eq!(c.asunto, "Kairos · Tus 2 equipos — semana del 9 al 15 nov");
    assert!(
        c.html
            .contains("Sistemas 89 % y Soporte 81 %. 7 actividades necesitan atención.")
    );
    assert!(
        c.html
            .contains("Así les fue a tus <strong>2 equipos</strong> la semana pasada.")
    );
    assert!(c.html.contains(">Equipo Sistemas</td>"));
    assert!(c.html.contains(">81 %</td></tr>"));
    assert!(c.html.contains(">Equipo Soporte</h2>"));
    assert!(
        c.html
            .contains("2 puntos menos que la semana anterior (83 %).")
    );
    assert!(c.html.contains("resumen semanal de los equipos."));
    assert!(c.texto.contains(
        "Así les fue a tus 2 equipos la semana pasada.
  Equipo Sistemas   89 %
  Equipo Soporte    81 %

EQUIPO SISTEMAS
Cumplimiento 89 % (semana anterior 84 %)
"
    ));
    assert!(
        c.texto
            .contains("  Ramón Ibarra          88 %   1 atrasada\n")
    );
    assert!(c.texto.contains("  Sofía Navarro    sin datos\n"));
    assert!(
        c.texto
            .contains("  · Reporte de satisfacción (Lucía Ortega) — omitida 1 vez\n")
    );
}

#[test]
fn semanal_sin_datos_dice_sin_datos_no_0() {
    let c = semanal(&[soporte()], BASE);
    assert!(
        c.html
            .contains("<span style=\"color:#4f5d57;\">sin datos</span>")
    );
    assert!(c.html.contains("border:1px dashed #b3bdb9;"));
    assert!(c.html.contains(">—</td>"));
    assert!(!c.html.contains(">0 %<"));
    let vacio = SemanalEquipo {
        porcentaje: None,
        porcentaje_anterior: None,
        personas: vec![persona("Sofía Navarro", None, 0)],
        atencion: vec![],
        ..soporte()
    };
    let c = semanal(&[vacio], BASE);
    assert!(
        c.html
            .contains("El equipo no tuvo actividades que contar esta semana.")
    );
    assert!(!c.html.contains("0 %"));
    assert!(!c.texto.contains("0 %"));
    assert!(c.texto.contains("sin datos"));
    // Sin "Necesitan atención" no va su separador.
    assert!(!c.html.contains("Necesitan atención"));
    assert!(!c.texto.contains("NECESITAN ATENCIÓN"));
}

#[test]
fn semanal_compara_igual_y_sin_semana_anterior() {
    let igual = SemanalEquipo {
        porcentaje: Some(84.4),
        porcentaje_anterior: Some(83.6),
        ..sistemas()
    };
    assert!(semanal(&[igual], BASE).html.contains(
        "El equipo cumplió el <strong>84 %</strong>, igual que la semana anterior (84 %)."
    ));
    let un_punto = SemanalEquipo {
        porcentaje: Some(85.0),
        porcentaje_anterior: Some(84.0),
        ..sistemas()
    };
    assert!(semanal(&[un_punto], BASE).html.contains("1 punto más que"));
    let sin_anterior = SemanalEquipo {
        porcentaje_anterior: None,
        ..sistemas()
    };
    let c = semanal(&[sin_anterior], BASE);
    assert!(
        c.html
            .contains("El equipo cumplió el <strong>89 %</strong>.</p>")
    );
    assert!(c.texto.contains("Cumplimiento 89 %\n"));
}

#[test]
fn fecha_que_cruza_de_mes() {
    let cruza = SemanalEquipo {
        desde: f("2026-10-27"),
        hasta: f("2026-11-02"),
        ..sistemas()
    };
    let c = semanal(&[cruza], BASE);
    assert_eq!(
        c.asunto,
        "Kairos · Equipo Sistemas — semana del 27 oct al 2 nov"
    );
    assert!(
        c.texto
            .starts_with("Kairos · mar 3 nov\nSemana del mar 27 oct al lun 2 nov\n")
    );
    assert!(c.html.contains("desde=2026-10-27&amp;hasta=2026-11-02"));
}

// ---------------------------------------------------------------- Prueba

#[test]
fn prueba_con_el_asunto_y_contenido_de_la_maqueta() {
    let c = prueba(&preferencias_andres(), Rol::Jefe, BASE);
    assert_eq!(c.asunto, "Kairos · Correo de prueba");
    assert!(c.html.contains("Tus avisos llegan bien a este correo."));
    assert!(c.html.contains(">Tienes activados</td>"));
    assert!(c.html.contains(">Abrir Mi cuenta</a>"));
    assert!(
        c.html
            .contains("Este correo lo pediste tú; no se repite solo.")
    );
    assert_eq!(
        c.texto,
        "Kairos

Si lees esto, tus avisos de Kairos llegan bien a este correo.

Lo pediste desde Mi cuenta. Si lo encontraste en spam o en promociones,
márcalo como correo normal para que los siguientes lleguen a tu bandeja.

TIENES ACTIVADOS
  · Resumen del día, a las 07:30
  · Nueva asignación, en cuanto ocurra
  · Resumen semanal del equipo, los lunes a las 07:30

Abrir Mi cuenta: https://kairos.example.com/cuenta#avisos

--
Este correo lo pediste tú; no se repite solo.
Cambiar mis avisos: https://kairos.example.com/cuenta#avisos
"
    );
}

#[test]
fn prueba_lista_solo_lo_activado() {
    // Un miembro no ve el semanal aunque el dato venga encendido.
    let p = Preferencias {
        resumen_activo: false,
        previo_activo: true,
        previo_minutos: 30,
        asignacion_activo: false,
        ..preferencias_andres()
    };
    let c = prueba(&p, Rol::Miembro, BASE);
    assert!(
        c.texto
            .contains("TIENES ACTIVADOS\n  · Antes de una actividad, 30 minutos antes\n\n")
    );
    assert!(!c.html.contains("Resumen semanal"));
    assert!(!c.html.contains("Resumen del día"));
    assert!(!c.html.contains("Nueva asignación"));
    // Sin nada activado lo dice.
    let nada = Preferencias {
        previo_activo: false,
        ..p
    };
    let c = prueba(&nada, Rol::Miembro, BASE);
    assert!(
        c.texto
            .contains("TIENES ACTIVADOS\n  · Ninguno por ahora\n\n")
    );
}

// ---------------------------------------------------------------- Comunes

#[test]
fn titulo_con_html_se_escapa_y_el_texto_plano_no() {
    let titulo = r#"<b>Respaldo & "copia"</b> 🚀"#;
    let escapado = "&lt;b&gt;Respaldo &amp; &quot;copia&quot;&lt;/b&gt; 🚀";
    let nombre = "Ana <O'Neil>";
    let nombre_escapado = "Ana &lt;O&#x27;Neil&gt;";
    let a = aviso(titulo, "2026-11-17", Some("08:00"), "Diaria");
    let r = ResumenDia {
        fecha: f("2026-11-17"),
        atrasadas: vec![atrasada(1, titulo, "2026-11-16")],
        hoy: vec![de_hoy(2, titulo, Some("08:00"))],
    };
    let equipo = SemanalEquipo {
        equipo_nombre: format!("Equipo {nombre}"),
        personas: vec![persona(nombre, Some(50.0), 1)],
        atencion: vec![atencion(titulo, nombre, MotivoAtencion::Omitida(1))],
        ..sistemas()
    };
    let correos = [
        resumen(&r, hora(7, 30), BASE),
        asignacion(&a, nombre, BASE),
        previo(&a, 15, false, BASE),
        semanal(std::slice::from_ref(&equipo), BASE),
        semanal(&[equipo, soporte()], BASE),
    ];
    // El resumen y el previo no llevan nombres de personas; los demás llevan los dos.
    let lleva_nombre = [false, true, false, true, true];
    for (c, con_nombre) in correos.iter().zip(lleva_nombre) {
        assert!(!c.html.contains("<b>"), "sin escapar en: {}", c.asunto);
        assert!(!c.html.contains("O'Neil"), "sin escapar en: {}", c.asunto);
        assert!(c.html.contains(escapado), "título en: {}", c.asunto);
        assert!(c.texto.contains(titulo), "título en: {}", c.asunto);
        if con_nombre {
            assert!(c.html.contains(nombre_escapado), "nombre en: {}", c.asunto);
            assert!(c.texto.contains(nombre), "nombre en: {}", c.asunto);
        }
        assert!(!c.texto.contains("&lt;") && !c.texto.contains("&amp;"));
        assert!(!c.asunto.contains("&lt;") && !c.asunto.contains("&#x27;"));
    }
    // El asunto lleva el título tal cual y el <title> escapado.
    assert_eq!(correos[2].asunto, format!("Kairos · A las 08:00: {titulo}"));
    assert!(
        correos[2]
            .html
            .contains(&format!("<title>Kairos · A las 08:00: {escapado}</title>"))
    );
    assert_eq!(
        correos[1].asunto,
        format!("Kairos · {nombre} te asignó «{titulo}»")
    );
}

/// Un `Item` de Hoy que trae comentario, motivo y subtareas.
fn item_con_secretos(serie_id: i64, fecha: &str, situacion: SituacionItem) -> Item {
    Item {
        serie_id,
        titulo: format!("Tarea {serie_id}"),
        hora: Some("09:00".to_string()),
        duracion_min: None,
        prioridad: "media".to_string(),
        fecha_original: f(fecha),
        fecha_efectiva: f(fecha),
        vence: f(fecha),
        plazo_dias: 1,
        situacion,
        a_tiempo: None,
        pospuesta: false,
        movida_por: None,
        comentario: Some("COMENTARIO-PRIVADO".to_string()),
        completada_hora: None,
        completada_por: None,
        version: 1,
        a_cargo: ACargo::Personas(vec![ResponsableSerie {
            id: 1,
            nombre: "Ana".to_string(),
            equipo_id: Some(1),
        }]),
        asignada: false,
        creador_nombre: None,
        categoria: None,
        subtareas: vec![SubtareaItem {
            id: 1,
            titulo: "SUBTAREA-PRIVADA".to_string(),
            hecha: false,
        }],
        motivo: Some("MOTIVO-PRIVADO".to_string()),
        atraso: None,
        puede_resolver: true,
        puede_editar: true,
        cubre_a: None,
        cubierta_por_nombre: None,
        cubierta_por_mi: false,
        cubierta_por: None,
    }
}

#[test]
fn ninguna_plantilla_lleva_descripcion_ni_comentario() {
    let vista = Hoy {
        fecha: f("2026-11-17"),
        atrasadas: vec![item_con_secretos(1, "2026-11-16", SituacionItem::Atrasada)],
        del_dia: vec![item_con_secretos(2, "2026-11-17", SituacionItem::Pendiente)],
        ausente_hasta: None,
        ausencias_por_revisar: None,
        respaldo_atrasado: None,
        avisos_alerta: None,
        descartadas: vec![(9, "DESCARTADA-PRIVADA".to_string())],
    };
    let r = resumen_dia(&vista).expect("trae pendientes");
    let a = aviso("Tarea 1", "2026-11-17", Some("09:00"), "Diaria");
    let correos = [
        resumen(&r, hora(7, 30), BASE),
        asignacion(&a, "Ana", BASE),
        previo(&a, 15, false, BASE),
        semanal(&[sistemas()], BASE),
        semanal(&[sistemas(), soporte()], BASE),
        prueba(&preferencias_andres(), Rol::Admin, BASE),
    ];
    assert!(correos[0].texto.contains("Tarea 1") && correos[0].texto.contains("Tarea 2"));
    for c in &correos {
        for parte in [&c.asunto, &c.html, &c.texto] {
            for prohibido in [
                "PRIVAD",
                "Descripción",
                "descripción",
                "Comentario",
                "comentario",
                "Subtarea",
                "subtarea",
                "Notas",
                "Motivo",
            ] {
                assert!(!parte.contains(prohibido), "{prohibido} en: {}", c.asunto);
            }
        }
    }
}

#[test]
fn base_con_ampersand_y_comillas_se_escapa_en_el_href() {
    let base = r#"https://kairos.example/a&b"c"#;
    let escapada = "https://kairos.example/a&amp;b&quot;c";
    let a = aviso("X", "2026-11-23", Some("09:00"), "Semanal");
    let correos = [
        resumen(&resumen_ivan(), hora(7, 30), base),
        asignacion(&a, "Ana", base),
        previo(&a, 15, false, base),
        semanal(&[sistemas()], base),
        prueba(&preferencias_andres(), Rol::Jefe, base),
    ];
    for c in &correos {
        // Ninguna comilla de la base cierra el atributo antes de tiempo.
        assert!(!c.html.contains(base), "base sin escapar en: {}", c.asunto);
        let hrefs: Vec<&str> = c.html.split("href=\"").skip(1).collect();
        assert!(hrefs.len() >= 2, "{}", c.asunto);
        for h in hrefs {
            assert!(h.starts_with(escapada), "{h}");
        }
        assert!(
            c.html
                .contains(&format!("href=\"{escapada}/cuenta#avisos\"")),
            "{}",
            c.asunto
        );
        // El texto plano lleva la base tal cual.
        assert!(c.texto.contains(&format!("{base}/cuenta#avisos")));
    }
    assert!(correos[1].html.contains(&format!(
        "href=\"{escapada}/actividad/12?fecha=2026-11-23\""
    )));
}

#[test]
fn enlaces_absolutos_con_la_base() {
    let a = aviso("X", "2026-11-23", Some("09:00"), "Semanal");
    let correos = [
        resumen(&resumen_ivan(), hora(7, 30), BASE),
        asignacion(&a, "Ana", BASE),
        previo(&a, 15, false, BASE),
        semanal(&[sistemas()], BASE),
        semanal(&[sistemas(), soporte()], BASE),
        prueba(&preferencias_andres(), Rol::Jefe, BASE),
    ];
    for c in &correos {
        // Todo href es absoluto y empieza por la base.
        let hrefs: Vec<&str> = c.html.split("href=\"").skip(1).collect();
        assert!(hrefs.len() >= 2, "{}", c.asunto);
        for h in hrefs {
            assert!(h.starts_with("https://kairos.example.com/"), "{h}");
        }
        assert!(
            c.html
                .contains("href=\"https://kairos.example.com/cuenta#avisos\"")
        );
        assert!(c.texto.contains("https://kairos.example.com/cuenta#avisos"));
    }
    assert!(
        correos[0]
            .html
            .contains("href=\"https://kairos.example.com/\"")
    );
    assert!(
        correos[1]
            .html
            .contains("href=\"https://kairos.example.com/actividad/12?fecha=2026-11-23\"")
    );
    assert!(
        correos[2]
            .html
            .contains("href=\"https://kairos.example.com/\"")
    );
    assert!(correos[3].html.contains(
        "href=\"https://kairos.example.com/seguimiento/estadisticas?desde=2026-11-09&amp;hasta=2026-11-15\""
    ));
    assert!(correos[3].texto.contains(
        "https://kairos.example.com/seguimiento/estadisticas?desde=2026-11-09&hasta=2026-11-15"
    ));
}

#[test]
fn tira_del_resumen_dice_vence() {
    let mut r = resumen_ivan();
    r.hoy[0].vence = Some(f("2026-11-18"));
    let c = resumen(&r, hora(7, 30), BASE);
    assert!(c.html.contains("vence mié 18"), "{}", c.html);
    assert!(
        c.texto
            .contains("Verificar respaldo nocturno · vence mié 18"),
        "{}",
        c.texto
    );
    // Solo la que tiene vence lleva el dato.
    assert_eq!(c.texto.matches("vence").count(), 1);
    assert_eq!(c.html.matches("vence ").count(), 1);
    // Con `vence` igual a hoy (o sin él) no se agrega dato.
    let sin = resumen(&resumen_ivan(), hora(7, 30), BASE);
    assert!(!sin.html.contains("vence") && !sin.texto.contains("vence"));
}

// ---------------------------------------------------------------- Ausencias

#[test]
fn periodo_de_una_ausencia() {
    assert_eq!(
        periodo(f("2027-01-05"), f("2027-01-16")),
        "del 5 al 16 de enero"
    );
    assert_eq!(
        periodo(f("2027-01-28"), f("2027-02-03")),
        "del 28 de enero al 3 de febrero"
    );
    assert_eq!(
        periodo(f("2026-12-28"), f("2027-01-03")),
        "del 28 de diciembre al 3 de enero"
    );
    assert_eq!(periodo(f("2027-01-05"), f("2027-01-05")), "del 5 de enero");
}

#[test]
fn correo_de_solicitud() {
    let c = solicitud_ausencia("Laura <Pérez>", f("2027-01-05"), f("2027-01-16"), BASE);
    assert_eq!(
        c.asunto,
        "Kairos · Laura <Pérez> pidió ausencia del 5 al 16 de enero"
    );
    assert!(
        c.html
            .contains("<strong>Laura &lt;Pérez&gt;</strong> pidió ausencia del 5 al 16 de enero.")
    );
    assert!(
        c.html
            .contains("href=\"https://kairos.example.com/administracion#ausencias\"")
    );
    assert!(c.html.contains("Revisar la solicitud"));
    assert!(c.html.contains("tienes activados los avisos de asignación"));
    assert!(
        c.texto.starts_with(
            "Kairos · mar 5 ene\n\nLaura <Pérez> pidió ausencia del 5 al 16 de enero.\n"
        )
    );
    assert!(
        c.texto
            .contains("Revisar la solicitud: https://kairos.example.com/administracion#ausencias")
    );
    assert!(
        c.texto
            .contains("Cambiar mis avisos: https://kairos.example.com/cuenta#avisos")
    );
}

#[test]
fn correo_de_decision() {
    let c = decision_ausencia(f("2027-01-05"), f("2027-01-16"), true, BASE);
    assert_eq!(
        c.asunto,
        "Kairos · Tu ausencia del 5 al 16 de enero fue aprobada"
    );
    assert!(
        c.texto
            .contains("Tu ausencia del 5 al 16 de enero fue aprobada.")
    );
    assert!(
        c.html
            .contains("href=\"https://kairos.example.com/cuenta#ausencias\"")
    );
    let c = decision_ausencia(f("2027-01-05"), f("2027-01-16"), false, BASE);
    assert_eq!(
        c.asunto,
        "Kairos · Tu ausencia del 5 al 16 de enero no fue aprobada"
    );
}

#[test]
fn correo_de_suplencia() {
    let c = suplencia("Laura", 2, f("2027-01-05"), f("2027-01-16"), BASE);
    assert_eq!(
        c.asunto,
        "Kairos · Cubrirás 2 actividades de Laura del 5 al 16 de enero"
    );
    assert!(
        c.html
            .contains("Cubrirás 2 actividades de Laura del 5 al 16 de enero.")
    );
    assert!(c.html.contains("Cubre a Laura"));
    assert!(c.html.contains("href=\"https://kairos.example.com/\""));
    assert!(
        c.texto
            .contains("Cubrirás 2 actividades de Laura del 5 al 16 de enero.")
    );
    let una = suplencia("Ana & Co", 1, f("2027-01-05"), f("2027-01-05"), BASE);
    assert_eq!(
        una.asunto,
        "Kairos · Cubrirás 1 actividad de Ana & Co del 5 de enero"
    );
    assert!(
        una.html
            .contains("Cubrirás 1 actividad de Ana &amp; Co del 5 de enero.")
    );
}

#[test]
fn semanal_con_ausencias() {
    let mut equipo = sistemas();
    equipo.ausencias = vec![
        AusenciaSemana {
            nombre: "Jorge Salas".to_string(),
            desde: f("2026-11-02"),
            hasta: f("2026-11-10"),
        },
        AusenciaSemana {
            nombre: "Paola <E>".to_string(),
            desde: f("2026-11-13"),
            hasta: f("2026-11-20"),
        },
    ];
    let c = semanal(&[equipo], BASE);
    // Son las de la semana que empieza el lunes del aviso, no las de la revisada.
    assert!(
        c.html.contains("Ausencias de esta semana · 2"),
        "{}",
        c.html
    );
    assert!(c.html.contains("Paola &lt;E&gt;"));
    assert!(c.html.contains("del 2 al 10 de noviembre"));
    assert!(
        c.texto.contains(
            "AUSENCIAS DE ESTA SEMANA (2)\n  · Jorge Salas — del 2 al 10 de noviembre\n  · Paola <E> — del 13 al 20 de noviembre"
        ),
        "{}",
        c.texto
    );
    // Sin ausencias, no hay sección.
    let sin = semanal(&[sistemas()], BASE);
    assert!(!sin.html.contains("Ausencias") && !sin.texto.contains("AUSENCIAS"));
}

#[test]
fn resumen_de_la_suplente_dice_a_quien_cubre() {
    let mut r = resumen_ivan();
    r.atrasadas[0].cubre_a = Some("Laura".to_string());
    r.hoy[2].cubre_a = Some("Laura".to_string());
    r.hoy[2].vence = Some(f("2026-11-18"));
    let c = resumen(&r, hora(7, 30), BASE);
    assert_eq!(c.html.matches("Cubre a Laura").count(), 2, "{}", c.html);
    assert!(c.html.contains("Cubre a Laura · vence mié 18"));
    assert!(
        c.texto
            .contains("Revisar licencias de antivirus — desde el viernes · cubre a Laura"),
        "{}",
        c.texto
    );
    assert!(
        c.texto
            .contains("Actualizar inventario de consumibles · cubre a Laura · vence mié 18")
    );
}
