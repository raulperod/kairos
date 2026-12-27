//! Texto de las notificaciones push, según la maqueta aprobada (`docs/maqueta/fase-5`). Es texto
//! plano (no se escapa) y solo lleva títulos, nombres, fechas y horas: nunca descripción,
//! comentario, motivo, notas ni subtareas.

use crate::actividades::a_cargo::nombre_de_equipo;
use crate::actividades::avisos::{AvisoActividad, ResumenDia, SemanalEquipo};
use crate::avisos::calendario::clave_previo;
use crate::correo::plantillas::{
    cambio, cifra, cuenta, fecha_corta, frase_decision, frase_suplencia, periodo, sin_barra,
};
use chrono::NaiveDate;
use serde::Serialize;

/// Caracteres como máximo del título y del cuerpo. Así el JSON cabe siempre en
/// `push::cifrado::MAXIMO_TEXTO` y se ve igual que en la maqueta.
const MAXIMO_TITULO: usize = 60;
const MAXIMO_CUERPO: usize = 120;

/// La carga útil JSON que lee el service worker.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Notificacion {
    pub titulo: String,
    pub cuerpo: String,
    pub url: String,
    pub tag: String,
}

/// Recorta por caracteres (no por bytes) y marca el corte con "…".
fn recortar(texto: &str, maximo: usize) -> String {
    if texto.chars().count() <= maximo {
        return texto.to_string();
    }
    let mut recortado: String = texto.chars().take(maximo.saturating_sub(1)).collect();
    recortado.push('…');
    recortado
}

fn armar(titulo: &str, cuerpo: &str, url: String, tag: String) -> Notificacion {
    Notificacion {
        titulo: recortar(titulo, MAXIMO_TITULO),
        cuerpo: recortar(cuerpo, MAXIMO_CUERPO),
        url,
        tag,
    }
}

/// "AAAA-MM-DD".
fn iso(fecha: NaiveDate) -> String {
    fecha.to_string()
}

/// Resumen matutino: "Tu día: 2 atrasadas, 4 para hoy".
pub fn resumen(r: &ResumenDia, base: &str) -> Notificacion {
    let base = sin_barra(base);
    let mut partes = Vec::new();
    if !r.atrasadas.is_empty() {
        partes.push(cuenta(r.atrasadas.len(), "atrasada", "atrasadas"));
    }
    if !r.hoy.is_empty() {
        partes.push(format!("{} para hoy", r.hoy.len()));
    }
    let titulo = if partes.is_empty() {
        "Tu día: nada pendiente".to_string()
    } else {
        format!("Tu día: {}", partes.join(", "))
    };
    // Lo primero: lo de hoy con hora; si no hay, la atrasada más vieja (vienen en ese orden);
    // y si tampoco, lo primero de hoy.
    let cuerpo = match r.hoy.iter().find_map(|l| l.hora.as_ref().map(|h| (l, h))) {
        Some((linea, hora)) => format!("Lo primero, a las {hora}: {}", linea.titulo),
        None => match (r.atrasadas.first(), r.hoy.first()) {
            (Some(a), _) => format!("Lo primero: {}", a.titulo),
            (None, Some(h)) => format!("Lo primero: {}", h.titulo),
            (None, None) => "Nada pendiente para hoy.".to_string(),
        },
    };
    armar(
        &titulo,
        &cuerpo,
        format!("{base}/"),
        format!("kairos-resumen-{}", iso(r.fecha)),
    )
}

/// Aviso de una actividad nueva a tu cargo. La etiqueta usa la serie y la fecha (no el id de la
/// auditoría): así la función no necesita datos de fuera.
pub fn asignacion(a: &AvisoActividad, asignada_por: &str, base: &str) -> Notificacion {
    let base = sin_barra(base);
    let cuando = match &a.hora {
        Some(h) => format!("{}, {h}", fecha_corta(a.fecha)),
        None => fecha_corta(a.fecha),
    };
    armar(
        &format!("{asignada_por} te asignó una actividad"),
        &format!("{} · empieza el {cuando}", a.titulo),
        format!("{base}/actividad/{}?fecha={}", a.serie_id, iso(a.original)),
        format!(
            "kairos-asignacion-{}",
            clave_previo(a.serie_id, a.original, a.original)
        ),
    )
}

/// Aviso `minutos` antes de una actividad con hora; `es_manana` si es del día siguiente. La
/// etiqueta es la clave del reclamo (`clave_previo` con `fecha_original` y `a.fecha`): una
/// ocurrencia pospuesta a la fecha de otra no la reemplaza en el equipo, y la que se movió
/// después de su aviso vuelve a sonar.
pub fn previo(
    a: &AvisoActividad,
    fecha_original: NaiveDate,
    minutos: u32,
    es_manana: bool,
    base: &str,
) -> Notificacion {
    let base = sin_barra(base);
    let en = format!(
        "En {minutos} {}",
        if minutos == 1 { "minuto" } else { "minutos" }
    );
    let titulo = match (&a.hora, es_manana) {
        (Some(h), true) => format!("{en}, a las {h} de mañana"),
        (Some(h), false) => format!("{en}, a las {h}"),
        (None, _) => en,
    };
    armar(
        &titulo,
        &a.titulo,
        format!("{base}/"),
        format!(
            "kairos-previo-{}",
            clave_previo(a.serie_id, fecha_original, a.fecha)
        ),
    )
}

/// "Equipo Sistemas": el nombre completo con `nombre_de_equipo` (el ayudante de
/// `ACargo::texto`), que no repite "Equipo" si el nombre ya lo trae.
fn nombre_completo(e: &SemanalEquipo) -> String {
    nombre_de_equipo(&e.equipo_nombre)
}

/// "Sistemas": el nombre completo sin su primera palabra ("Equipo", en cualquier forma), para
/// la lista de varios equipos. Un nombre que es solo "Equipo" se queda así.
fn nombre_corto(e: &SemanalEquipo) -> String {
    let completo = nombre_completo(e);
    match completo.split_once(char::is_whitespace) {
        Some((_, resto)) if !resto.trim().is_empty() => resto.trim_start().to_string(),
        _ => completo,
    }
}

/// Resumen semanal: una sola notificación, de un equipo o de la administración.
pub fn semanal(equipos: &[SemanalEquipo], base: &str) -> Notificacion {
    let base = sin_barra(base);
    let total_atencion: usize = equipos.iter().map(|e| e.atencion.len()).sum();
    let atencion = match total_atencion {
        0 => None,
        1 => Some("1 actividad necesita atención".to_string()),
        n => Some(format!("{n} actividades necesitan atención")),
    };
    let (titulo, mut partes) = match equipos {
        [] => ("Tus equipos la semana pasada".to_string(), Vec::new()),
        [e] => {
            let titulo = match e.porcentaje {
                Some(_) => format!(
                    "{}: {} la semana pasada",
                    nombre_completo(e),
                    cifra(e.porcentaje, "")
                ),
                None => format!("{}: sin datos la semana pasada", nombre_completo(e)),
            };
            let comparacion = match (e.porcentaje, e.porcentaje_anterior) {
                (Some(ahora), Some(antes)) => Some(format!("{} la anterior", cambio(ahora, antes))),
                _ => None,
            };
            (titulo, comparacion.into_iter().collect())
        }
        varios => {
            let cifras: Vec<String> = varios
                .iter()
                .map(|e| format!("{} {}", nombre_corto(e), cifra(e.porcentaje, "sin datos")))
                .collect();
            (
                format!("Tus {} equipos la semana pasada", varios.len()),
                vec![cifras.join(" · ")],
            )
        }
    };
    // Las ausencias son de la semana que empieza hoy, no de la revisada.
    let total_ausencias: usize = equipos.iter().map(|e| e.ausencias.len()).sum();
    let ausencias = match total_ausencias {
        0 => None,
        1 => Some("1 ausencia esta semana".to_string()),
        n => Some(format!("{n} ausencias esta semana")),
    };
    let cuentas: Vec<String> = atencion.into_iter().chain(ausencias).collect();
    // Las cuentas van al final; si el cuerpo no cabe (muchos equipos), van primero para que el
    // recorte se coma la lista de cifras y no a ellas.
    let largo: usize = partes
        .iter()
        .chain(&cuentas)
        .map(|p| p.chars().count() + " · ".chars().count())
        .sum();
    if largo > MAXIMO_CUERPO + " · ".chars().count() {
        partes.splice(0..0, cuentas);
    } else {
        partes.extend(cuentas);
    }
    // Todos los equipos comparten la semana; el lunes es el día siguiente a su fin.
    let (url, tag) = match equipos.first() {
        Some(e) => {
            let lunes = e.hasta.succ_opt().unwrap_or(e.hasta);
            (
                format!(
                    "{base}/seguimiento/estadisticas?desde={}&hasta={}",
                    iso(e.desde),
                    iso(e.hasta)
                ),
                format!("kairos-semanal-{}", iso(lunes)),
            )
        }
        None => (
            format!("{base}/seguimiento/estadisticas"),
            "kairos-semanal-sin-equipos".to_string(),
        ),
    };
    armar(&titulo, &partes.join(" · "), url, tag)
}

/// A quien decide: "Laura pidió ausencia del 5 al 16 de enero". La etiqueta es de la ausencia:
/// una solicitud nueva de la misma la reemplaza.
pub fn solicitud_ausencia(
    nombre: &str,
    ausencia_id: i64,
    desde: NaiveDate,
    hasta: NaiveDate,
    base: &str,
) -> Notificacion {
    armar(
        "Solicitud de ausencia",
        &format!("{nombre} pidió ausencia {}", periodo(desde, hasta)),
        format!("{}/administracion#ausencias", sin_barra(base)),
        format!("kairos-ausencia-{ausencia_id}-solicitud"),
    )
}

/// A la persona: "Tu ausencia del 5 al 16 de enero fue aprobada" (o "no fue aprobada").
pub fn decision_ausencia(
    ausencia_id: i64,
    desde: NaiveDate,
    hasta: NaiveDate,
    aprobada: bool,
    base: &str,
) -> Notificacion {
    let titulo = if aprobada {
        "Ausencia aprobada"
    } else {
        "Ausencia no aprobada"
    };
    armar(
        titulo,
        &frase_decision(desde, hasta, aprobada),
        format!("{}/cuenta#ausencias", sin_barra(base)),
        format!("kairos-ausencia-{ausencia_id}-decision"),
    )
}

/// A cada suplente: "Cubrirás 2 actividades de Laura del 5 al 16 de enero". Un cambio de
/// suplencias de la misma ausencia reemplaza la anterior.
pub fn suplencia(
    titular: &str,
    actividades: u32,
    ausencia_id: i64,
    desde: NaiveDate,
    hasta: NaiveDate,
    base: &str,
) -> Notificacion {
    armar(
        "Nueva suplencia",
        &frase_suplencia(titular, actividades, desde, hasta),
        format!("{}/", sin_barra(base)),
        format!("kairos-ausencia-{ausencia_id}-suplencia"),
    )
}

/// La notificación de prueba de Mi cuenta. `clave` es la de su reclamo (el instante al minuto):
/// cada prueba tiene su etiqueta y la siguiente no reemplaza en silencio a la anterior.
pub fn prueba(clave: &str, base: &str) -> Notificacion {
    armar(
        "Las notificaciones de Kairos funcionan",
        "Te llegarán aquí, en este navegador.",
        format!("{}/cuenta#avisos", sin_barra(base)),
        format!("kairos-prueba-{clave}"),
    )
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::actividades::avisos::{
        AusenciaSemana, AvisoActividad, LineaAtencion, LineaAtrasada, LineaHoy, LineaPersona,
        MotivoAtencion, ResumenDia, SemanalEquipo,
    };
    use crate::push::cifrado::{ClavesCliente, MAXIMO_TEXTO, cifrar_aleatorio};
    use chrono::NaiveDate;
    use p256::SecretKey;
    use p256::elliptic_curve::sec1::ToSec1Point;

    const BASE: &str = "https://kairos.example.com";

    fn fecha(a: i32, m: u32, d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(a, m, d).unwrap()
    }

    fn atrasada(serie_id: i64, titulo: &str, dia: u32) -> LineaAtrasada {
        LineaAtrasada {
            serie_id,
            titulo: titulo.into(),
            fecha: fecha(2026, 11, dia),
            cubre_a: None,
        }
    }

    fn hoy(serie_id: i64, titulo: &str, hora: Option<&str>) -> LineaHoy {
        LineaHoy {
            serie_id,
            titulo: titulo.into(),
            hora: hora.map(Into::into),
            atraso: None,
            vence: None,
            cubre_a: None,
        }
    }

    fn resumen_de(atrasadas: usize, hoy_lineas: Vec<LineaHoy>) -> ResumenDia {
        ResumenDia {
            fecha: fecha(2026, 11, 24),
            atrasadas: (0..atrasadas)
                .map(|i| atrasada(i as i64, &format!("Atrasada {}", i + 1), 10 + i as u32))
                .collect(),
            hoy: hoy_lineas,
        }
    }

    fn aviso(titulo: &str, hora: Option<&str>) -> AvisoActividad {
        AvisoActividad {
            serie_id: 7,
            titulo: titulo.into(),
            fecha: fecha(2026, 11, 23),
            original: fecha(2026, 11, 23),
            hora: hora.map(Into::into),
            repeticion: "Una vez",
        }
    }

    fn equipo(
        nombre: &str,
        porcentaje: Option<f64>,
        anterior: Option<f64>,
        atencion: usize,
    ) -> SemanalEquipo {
        SemanalEquipo {
            equipo_id: 1,
            equipo_nombre: nombre.into(),
            desde: fecha(2026, 11, 16),
            hasta: fecha(2026, 11, 22),
            porcentaje,
            porcentaje_anterior: anterior,
            personas: vec![LineaPersona {
                nombre: "Iván".into(),
                porcentaje,
                sin_resolver: 1,
            }],
            atencion: (0..atencion)
                .map(|i| LineaAtencion {
                    serie_id: i as i64,
                    titulo: format!("Serie {i}"),
                    responsable: "Iván".into(),
                    motivo: MotivoAtencion::Omitida(1),
                })
                .collect(),
            ausencias: Vec::new(),
        }
    }

    #[test]
    fn resumen_con_atrasadas_y_hoy_con_hora() {
        let r = resumen_de(
            2,
            vec![
                hoy(1, "Sin hora", None),
                hoy(2, "Verificar respaldo nocturno", Some("08:00")),
                hoy(3, "Otra", Some("09:00")),
                hoy(4, "Última", None),
            ],
        );
        let n = resumen(&r, BASE);
        assert_eq!(n.titulo, "Tu día: 2 atrasadas, 4 para hoy");
        assert_eq!(
            n.cuerpo,
            "Lo primero, a las 08:00: Verificar respaldo nocturno"
        );
        assert_eq!(n.url, "https://kairos.example.com/");
        assert_eq!(n.tag, "kairos-resumen-2026-11-24");
    }

    #[test]
    fn resumen_sin_nada_con_hora_empieza_por_la_atrasada_mas_vieja() {
        let r = resumen_de(2, vec![hoy(1, "A", None)]);
        let n = resumen(&r, BASE);
        assert_eq!(n.titulo, "Tu día: 2 atrasadas, 1 para hoy");
        assert_eq!(n.cuerpo, "Lo primero: Atrasada 1");
    }

    #[test]
    fn resumen_sin_atrasadas_y_singulares() {
        let n = resumen(
            &resumen_de(0, (0..4).map(|i| hoy(i, "T", None)).collect()),
            BASE,
        );
        assert_eq!(n.titulo, "Tu día: 4 para hoy");
        assert_eq!(n.cuerpo, "Lo primero: T");
        let n = resumen(&resumen_de(1, vec![hoy(1, "T", Some("07:30"))]), BASE);
        assert_eq!(n.titulo, "Tu día: 1 atrasada, 1 para hoy");
    }

    #[test]
    fn resumen_sin_nada_para_hoy() {
        let n = resumen(&resumen_de(2, vec![]), BASE);
        assert_eq!(n.titulo, "Tu día: 2 atrasadas");
        assert_eq!(n.cuerpo, "Lo primero: Atrasada 1");
        let n = resumen(&resumen_de(1, vec![]), BASE);
        assert_eq!(n.titulo, "Tu día: 1 atrasada");
        // Vacío: no debería llegar, pero no hay pánico.
        let n = resumen(&resumen_de(0, vec![]), BASE);
        assert_eq!(n.titulo, "Tu día: nada pendiente");
    }

    #[test]
    fn avisos_de_ausencia() {
        let (desde, hasta) = (fecha(2027, 1, 5), fecha(2027, 1, 16));
        let n = solicitud_ausencia("Laura", 30, desde, hasta, BASE);
        assert_eq!(n.titulo, "Solicitud de ausencia");
        assert_eq!(n.cuerpo, "Laura pidió ausencia del 5 al 16 de enero");
        assert_eq!(n.url, "https://kairos.example.com/administracion#ausencias");
        assert_eq!(n.tag, "kairos-ausencia-30-solicitud");
        let n = decision_ausencia(30, desde, hasta, true, &format!("{BASE}/"));
        assert_eq!(n.titulo, "Ausencia aprobada");
        assert_eq!(n.cuerpo, "Tu ausencia del 5 al 16 de enero fue aprobada");
        assert_eq!(n.url, "https://kairos.example.com/cuenta#ausencias");
        assert_eq!(n.tag, "kairos-ausencia-30-decision");
        let n = decision_ausencia(30, desde, hasta, false, BASE);
        assert_eq!(n.titulo, "Ausencia no aprobada");
        assert_eq!(n.cuerpo, "Tu ausencia del 5 al 16 de enero no fue aprobada");
        let n = suplencia("Laura", 2, 30, desde, hasta, BASE);
        assert_eq!(n.titulo, "Nueva suplencia");
        assert_eq!(
            n.cuerpo,
            "Cubrirás 2 actividades de Laura del 5 al 16 de enero"
        );
        assert_eq!(n.url, "https://kairos.example.com/");
        assert_eq!(n.tag, "kairos-ausencia-30-suplencia");
        let n = suplencia("Laura", 1, 30, desde, desde, BASE);
        assert_eq!(n.cuerpo, "Cubrirás 1 actividad de Laura del 5 de enero");
    }

    #[test]
    fn asignacion_con_y_sin_hora() {
        let n = asignacion(
            &aviso("Conciliar accesos de usuarios", Some("09:00")),
            "Andrés Valdez",
            BASE,
        );
        assert_eq!(n.titulo, "Andrés Valdez te asignó una actividad");
        assert_eq!(
            n.cuerpo,
            "Conciliar accesos de usuarios · empieza el lun 23 nov, 09:00"
        );
        assert_eq!(
            n.url,
            "https://kairos.example.com/actividad/7?fecha=2026-11-23"
        );
        assert_eq!(n.tag, "kairos-asignacion-7:2026-11-23");
        let n = asignacion(
            &aviso("Conciliar", None),
            "Andrés Valdez",
            &format!("{BASE}/"),
        );
        assert_eq!(n.cuerpo, "Conciliar · empieza el lun 23 nov");
        assert_eq!(
            n.url,
            "https://kairos.example.com/actividad/7?fecha=2026-11-23"
        );
    }

    #[test]
    fn asignacion_movida_dice_cuando_toca_y_enlaza_la_original() {
        let a = AvisoActividad {
            fecha: fecha(2027, 5, 17),
            original: fecha(2027, 5, 15),
            ..aviso("Reporte", None)
        };
        let n = asignacion(&a, "Andrés Valdez", BASE);
        assert_eq!(n.cuerpo, "Reporte · empieza el lun 17 may");
        assert_eq!(
            n.url,
            "https://kairos.example.com/actividad/7?fecha=2027-05-15"
        );
        assert_eq!(n.tag, "kairos-asignacion-7:2027-05-15");
    }

    #[test]
    fn previo_de_hoy_y_de_manana() {
        let a = aviso("Verificar respaldo nocturno", Some("08:00"));
        let n = previo(&a, a.fecha, 15, false, BASE);
        assert_eq!(n.titulo, "En 15 minutos, a las 08:00");
        assert_eq!(n.cuerpo, "Verificar respaldo nocturno");
        assert_eq!(n.url, "https://kairos.example.com/");
        assert_eq!(n.tag, "kairos-previo-7:2026-11-23");
        let a = aviso("Revisar bitácora del servidor", Some("00:10"));
        let n = previo(&a, a.fecha, 15, true, BASE);
        assert_eq!(n.titulo, "En 15 minutos, a las 00:10 de mañana");
        assert_eq!(n.cuerpo, "Revisar bitácora del servidor");
        assert_eq!(
            previo(&a, a.fecha, 1, false, BASE).titulo,
            "En 1 minuto, a las 00:10"
        );
        let x = aviso("X", None);
        assert_eq!(previo(&x, x.fecha, 5, false, BASE).titulo, "En 5 minutos");
    }

    #[test]
    fn el_tag_del_previo_es_la_clave_del_reclamo() {
        // Una ocurrencia del 20 pospuesta al 23 (fecha efectiva): su etiqueta es la de su clave
        // de reclamo, con las dos fechas, y no choca con la del 23.
        let pospuesta = aviso("Verificar respaldo nocturno", Some("08:00"));
        let original = fecha(2026, 11, 20);
        let n = previo(&pospuesta, original, 15, false, BASE);
        assert_eq!(n.tag, "kairos-previo-7:2026-11-20:2026-11-23");
        assert_eq!(
            n.tag,
            format!(
                "kairos-previo-{}",
                clave_previo(7, original, pospuesta.fecha)
            )
        );
        assert_ne!(
            n.tag,
            previo(&pospuesta, pospuesta.fecha, 15, false, BASE).tag
        );
    }

    #[test]
    fn semanal_de_un_equipo() {
        let n = semanal(&[equipo("Sistemas", Some(89.0), Some(84.0), 4)], BASE);
        assert_eq!(n.titulo, "Equipo Sistemas: 89 % la semana pasada");
        assert_eq!(
            n.cuerpo,
            "5 puntos más que la anterior · 4 actividades necesitan atención"
        );
        assert_eq!(
            n.url,
            "https://kairos.example.com/seguimiento/estadisticas?desde=2026-11-16&hasta=2026-11-22"
        );
        assert_eq!(n.tag, "kairos-semanal-2026-11-23");
        // El prefijo no se duplica (`nombre_de_equipo`, como `ACargo::texto`), tampoco si el
        // nombre lo trae en minúsculas o con espacios al inicio.
        let n = semanal(&[equipo("Equipo Sistemas", Some(89.0), None, 0)], BASE);
        assert_eq!(n.titulo, "Equipo Sistemas: 89 % la semana pasada");
        assert_eq!(n.cuerpo, "");
        let n = semanal(&[equipo("  equipo Sistemas", Some(89.0), None, 0)], BASE);
        assert_eq!(n.titulo, "equipo Sistemas: 89 % la semana pasada");
        let n = semanal(&[equipo("EQUIPO", None, None, 0)], BASE);
        assert_eq!(n.titulo, "EQUIPO: sin datos la semana pasada");
    }

    #[test]
    fn semanal_cuenta_las_ausencias_de_esta_semana() {
        let ausencia = |nombre: &str| AusenciaSemana {
            nombre: nombre.into(),
            desde: fecha(2026, 11, 23),
            hasta: fecha(2026, 11, 27),
        };
        let mut e = equipo("S", Some(80.0), None, 1);
        e.ausencias = vec![ausencia("Laura")];
        let n = semanal(&[e.clone()], BASE);
        assert_eq!(
            n.cuerpo,
            "1 actividad necesita atención · 1 ausencia esta semana"
        );
        e.ausencias.push(ausencia("Beto"));
        let mut otro = equipo("T", None, None, 0);
        otro.ausencias = vec![ausencia("Ana")];
        let n = semanal(&[e, otro], BASE);
        assert!(
            n.cuerpo.ends_with(" · 3 ausencias esta semana"),
            "{}",
            n.cuerpo
        );
        // Sin ausencias, nada.
        let n = semanal(&[equipo("S", Some(80.0), None, 0)], BASE);
        assert!(!n.cuerpo.contains("ausencia"), "{}", n.cuerpo);
    }

    #[test]
    fn semanal_largo_no_pierde_las_cuentas() {
        // Muchos equipos con nombre largo: la lista de cifras pasa de 120 caracteres. Las
        // cuentas (atención y ausencias) van primero para que el recorte no se las coma.
        let mut equipos: Vec<SemanalEquipo> = (0..8)
            .map(|i| {
                equipo(
                    &format!("Equipo Operaciones Regionales {i}"),
                    Some(80.0),
                    None,
                    0,
                )
            })
            .collect();
        equipos[0].atencion = equipo("x", None, None, 2).atencion;
        equipos[7].ausencias = vec![AusenciaSemana {
            nombre: "Laura".into(),
            desde: fecha(2026, 11, 23),
            hasta: fecha(2026, 11, 27),
        }];
        let n = semanal(&equipos, BASE);
        assert_eq!(n.cuerpo.chars().count(), MAXIMO_CUERPO, "{}", n.cuerpo);
        assert!(
            n.cuerpo
                .starts_with("2 actividades necesitan atención · 1 ausencia esta semana · "),
            "{}",
            n.cuerpo
        );
        assert!(n.cuerpo.ends_with('…'), "{}", n.cuerpo);
    }

    #[test]
    fn semanal_comparaciones_y_singulares() {
        let n = semanal(&[equipo("S", Some(80.0), Some(85.0), 1)], BASE);
        assert_eq!(
            n.cuerpo,
            "5 puntos menos que la anterior · 1 actividad necesita atención"
        );
        let n = semanal(&[equipo("S", Some(80.0), Some(80.0), 0)], BASE);
        assert_eq!(n.cuerpo, "igual que la anterior");
        let n = semanal(&[equipo("S", None, Some(80.0), 0)], BASE);
        assert_eq!(n.titulo, "Equipo S: sin datos la semana pasada");
        assert_eq!(n.cuerpo, "");
        let n = semanal(&[equipo("S", None, None, 2)], BASE);
        assert_eq!(n.cuerpo, "2 actividades necesitan atención");
    }

    #[test]
    fn semanal_de_la_administracion() {
        let n = semanal(
            &[
                equipo("Equipo Sistemas", Some(89.0), Some(84.0), 4),
                equipo("Soporte", Some(81.0), None, 3),
            ],
            BASE,
        );
        assert_eq!(n.titulo, "Tus 2 equipos la semana pasada");
        assert_eq!(
            n.cuerpo,
            "Sistemas 89 % · Soporte 81 % · 7 actividades necesitan atención"
        );
        // En la lista va el nombre corto, sin "Equipo" aunque venga en minúsculas.
        let n = semanal(
            &[
                equipo("equipo Sistemas", Some(89.0), None, 0),
                equipo("Soporte", Some(81.0), None, 0),
            ],
            BASE,
        );
        assert_eq!(n.cuerpo, "Sistemas 89 % · Soporte 81 %");
        let n = semanal(
            &[equipo("A", None, None, 0), equipo("B", Some(50.0), None, 1)],
            BASE,
        );
        assert_eq!(
            n.cuerpo,
            "A sin datos · B 50 % · 1 actividad necesita atención"
        );
    }

    #[test]
    fn semanal_sin_equipos_no_entra_en_panico() {
        let n = semanal(&[], BASE);
        assert_eq!(n.titulo, "Tus equipos la semana pasada");
        assert!(n.url.starts_with(BASE));
    }

    #[test]
    fn prueba_dice_lo_de_la_maqueta() {
        let n = prueba("2026-11-17T17:42", BASE);
        assert_eq!(n.titulo, "Las notificaciones de Kairos funcionan");
        assert_eq!(n.cuerpo, "Te llegarán aquí, en este navegador.");
        assert_eq!(n.url, "https://kairos.example.com/cuenta#avisos");
        // Una etiqueta por prueba (la clave de su reclamo): la siguiente no reemplaza en
        // silencio a la anterior.
        assert_eq!(n.tag, "kairos-prueba-2026-11-17T17:42");
    }

    #[test]
    fn titulo_largo_se_recorta_con_puntos_suspensivos() {
        let largo = "ñ".repeat(300);
        let n = previo(
            &aviso(&largo, Some("08:00")),
            fecha(2026, 11, 23),
            15,
            false,
            BASE,
        );
        assert_eq!(n.cuerpo.chars().count(), 120);
        assert_eq!(n.cuerpo, format!("{}…", "ñ".repeat(119)));
        let n = asignacion(&aviso("X", None), &largo, BASE);
        assert_eq!(n.titulo.chars().count(), 60);
        assert!(n.titulo.ends_with('…'));
        // Justo en el límite no se recorta.
        let justo = "a".repeat(120);
        assert_eq!(
            previo(
                &aviso(&justo, Some("08:00")),
                fecha(2026, 11, 23),
                5,
                false,
                BASE
            )
            .cuerpo,
            justo
        );
    }

    #[test]
    fn nunca_lleva_descripcion_ni_comentario() {
        // Los tipos de la fase 4 no traen descripción ni comentario: lo que escribe la persona
        // en ellos nunca llega aquí. Se comprueba que ningún campo los nombra.
        let r = resumen_de(1, vec![hoy(1, "Respaldo", Some("08:00"))]);
        let a = aviso("Respaldo", Some("08:00"));
        let s = equipo("Sistemas", Some(80.0), Some(70.0), 2);
        let todas = [
            resumen(&r, BASE),
            asignacion(&a, "Andrés Valdez", BASE),
            previo(&a, a.fecha, 15, false, BASE),
            semanal(&[s], BASE),
            prueba("2026-11-17T17:42", BASE),
        ];
        for n in todas {
            let json = serde_json::to_string(&n).unwrap().to_lowercase();
            for prohibido in [
                "descripcion",
                "descripción",
                "comentario",
                "motivo",
                "subtarea",
            ] {
                assert!(!json.contains(prohibido), "{json}");
            }
        }
    }

    #[test]
    fn json_cifrado_cabe() {
        let mut privada = [0u8; 32];
        getrandom::fill(&mut privada).unwrap();
        let publica = SecretKey::from_slice(&privada)
            .unwrap()
            .public_key()
            .to_sec1_point(false);
        let cliente = ClavesCliente {
            p256dh: publica.as_bytes().try_into().unwrap(),
            auth: [3; 16],
        };
        let largo = "ñ😀".repeat(150);
        let r = ResumenDia {
            fecha: fecha(2026, 11, 24),
            atrasadas: vec![atrasada(1, &largo, 1)],
            hoy: vec![hoy(2, &largo, Some("08:00"))],
        };
        let a = aviso(&largo, Some("08:00"));
        let todas = [
            resumen(&r, BASE),
            asignacion(&a, &largo, BASE),
            previo(&a, a.fecha, 15, true, BASE),
            semanal(&[equipo(&largo, Some(1.0), Some(2.0), 99)], BASE),
            semanal(
                &[
                    equipo(&largo, Some(1.0), None, 9),
                    equipo(&largo, None, None, 9),
                ],
                BASE,
            ),
        ];
        for n in todas {
            let json = serde_json::to_vec(&n).unwrap();
            assert!(json.len() <= MAXIMO_TEXTO, "{} bytes", json.len());
            cifrar_aleatorio(&json, &cliente).unwrap();
        }
    }
}
