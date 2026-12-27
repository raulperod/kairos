//! Plantillas de los correos de aviso, según la maqueta aprobada (`docs/maqueta/fase-4/correos`):
//! tablas, estilos en línea y colores en hexadecimal. Solo títulos, fechas, horas y nombres; todo
//! texto del usuario se escapa en el HTML y va tal cual en el asunto y en el texto plano.
//!
//! Escribir con `write!` en un `String` no puede fallar, por eso se descarta su `fmt::Result`.

use std::fmt::Write;

use chrono::{Datelike, NaiveDate, NaiveTime, Timelike};

use crate::actividades::avisos::{
    AusenciaSemana, AvisoActividad, LineaAtencion, LineaPersona, MotivoAtencion, ResumenDia,
    SemanalEquipo,
};
use crate::avisos::preferencias::{HORA_SEMANAL, Preferencias};
use crate::permisos::Rol;

/// Un correo listo para enviar.
#[derive(Debug, Clone, PartialEq)]
pub struct Correo {
    pub asunto: String,
    pub html: String,
    pub texto: String,
}

// Tema claro de la maqueta; las reglas semitransparentes ya van aplanadas sobre la tarjeta.
const CHAROLA: &str = "#e8edea";
const TARJETA: &str = "#f5f8f5";
const ALZADA: &str = "#fbfcfb";
const CAMPO: &str = "#edf1ee";
const TINTA: &str = "#16201c";
const TINTA2: &str = "#3c4a44";
const TINTA3: &str = "#4f5d57";
const IMPRESA: &str = "#1b5a51";
const SOBRE: &str = "#f5f8f5";
const EXITO: &str = "#33388f";
const AVISO: &str = "#7f4c00";
const AVISO_TINTE: &str = "#f4ead6";
const REGLA_SUAVE: &str = "#e1e6e3";
const REGLA: &str = "#d2d9d5";
const REGLA_FUERTE: &str = "#b3bdb9";
const SANS: &str = "'Atkinson Hyperlegible Next','Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO: &str =
    "'Atkinson Hyperlegible Mono','Cascadia Mono',Consolas,Menlo,'Courier New',monospace";

const DIAS_CORTOS: [&str; 7] = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];
const DIAS: [&str; 7] = [
    "lunes",
    "martes",
    "miércoles",
    "jueves",
    "viernes",
    "sábado",
    "domingo",
];
const MESES_CORTOS: [&str; 12] = [
    "ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic",
];
const MESES: [&str; 12] = [
    "enero",
    "febrero",
    "marzo",
    "abril",
    "mayo",
    "junio",
    "julio",
    "agosto",
    "septiembre",
    "octubre",
    "noviembre",
    "diciembre",
];

/// Escapa `&`, `<`, `>`, `"` y `'` para meter texto en HTML (contenido o atributo).
pub fn escapar(texto: &str) -> String {
    let mut salida = String::with_capacity(texto.len());
    for c in texto.chars() {
        match c {
            '&' => salida.push_str("&amp;"),
            '<' => salida.push_str("&lt;"),
            '>' => salida.push_str("&gt;"),
            '"' => salida.push_str("&quot;"),
            '\'' => salida.push_str("&#x27;"),
            otro => salida.push(otro),
        }
    }
    salida
}

// ---------------------------------------------------------------- Fechas en español

fn dia_corto(fecha: NaiveDate) -> &'static str {
    let i = fecha.weekday().num_days_from_monday() as usize;
    DIAS_CORTOS.get(i).copied().unwrap_or_default()
}

/// "lunes".
pub(crate) fn dia_largo(fecha: NaiveDate) -> &'static str {
    let i = fecha.weekday().num_days_from_monday() as usize;
    DIAS.get(i).copied().unwrap_or_default()
}

fn mes_corto(fecha: NaiveDate) -> &'static str {
    MESES_CORTOS
        .get(fecha.month0() as usize)
        .copied()
        .unwrap_or_default()
}

/// "17 nov".
fn dia_mes(fecha: NaiveDate) -> String {
    format!("{} {}", fecha.day(), mes_corto(fecha))
}

/// "vie 13".
fn dia_numero(fecha: NaiveDate) -> String {
    format!("{} {}", dia_corto(fecha), fecha.day())
}

/// "3 fechas sin hacer" ("1 fecha sin hacer" en singular).
fn fechas_sin_hacer(n: u32) -> String {
    if n == 1 {
        "1 fecha sin hacer".to_string()
    } else {
        format!("{n} fechas sin hacer")
    }
}

/// "mar 17 nov".
pub(crate) fn fecha_corta(fecha: NaiveDate) -> String {
    format!("{} {}", dia_corto(fecha), dia_mes(fecha))
}

/// "martes 17 nov".
fn fecha_larga(fecha: NaiveDate) -> String {
    format!("{} {}", dia_largo(fecha), dia_mes(fecha))
}

/// "lunes 23 de noviembre".
fn fecha_completa(fecha: NaiveDate) -> String {
    let mes = MESES
        .get(fecha.month0() as usize)
        .copied()
        .unwrap_or_default();
    format!("{} {} de {}", dia_largo(fecha), fecha.day(), mes)
}

/// "5 de enero".
fn dia_de_mes(fecha: NaiveDate) -> String {
    let mes = MESES
        .get(fecha.month0() as usize)
        .copied()
        .unwrap_or_default();
    format!("{} de {mes}", fecha.day())
}

/// El periodo de una ausencia: "del 5 al 16 de enero", "del 28 de enero al 3 de febrero" o, de
/// un solo día, "del 5 de enero".
pub(crate) fn periodo(desde: NaiveDate, hasta: NaiveDate) -> String {
    if desde == hasta {
        format!("del {}", dia_de_mes(desde))
    } else if desde.year() == hasta.year() && desde.month() == hasta.month() {
        format!("del {} al {}", desde.day(), dia_de_mes(hasta))
    } else {
        format!("del {} al {}", dia_de_mes(desde), dia_de_mes(hasta))
    }
}

/// `HH:MM`.
fn hhmm(hora: NaiveTime) -> String {
    format!("{:02}:{:02}", hora.hour(), hora.minute())
}

/// Los dos extremos de una semana: "9" y "15 nov", o "27 oct" y "2 nov" si cruza de mes.
/// Con `con_dia`, cada extremo lleva su día abreviado ("lun 9", "dom 15 nov").
fn extremos(desde: NaiveDate, hasta: NaiveDate, con_dia: bool) -> (String, String) {
    let mismo_mes = desde.year() == hasta.year() && desde.month() == hasta.month();
    let inicio = match (mismo_mes, con_dia) {
        (true, false) => desde.day().to_string(),
        (true, true) => dia_numero(desde),
        (false, false) => dia_mes(desde),
        (false, true) => fecha_corta(desde),
    };
    let fin = if con_dia {
        fecha_corta(hasta)
    } else {
        dia_mes(hasta)
    };
    (inicio, fin)
}

// ---------------------------------------------------------------- Palabras

/// "1 atrasada", "2 atrasadas".
pub(crate) fn cuenta(n: usize, singular: &str, plural: &str) -> String {
    format!("{n} {}", if n == 1 { singular } else { plural })
}

fn veces(n: u32) -> String {
    format!("{n} {}", if n == 1 { "vez" } else { "veces" })
}

/// Cómo se repite, para una frase ("se repite cada semana"); `None` si es una sola vez.
fn cada(repeticion: &str) -> Option<&'static str> {
    match repeticion {
        "Diaria" => Some("a diario"),
        "Semanal" => Some("cada semana"),
        "Mensual" => Some("cada mes"),
        "Anual" => Some("cada año"),
        _ => None,
    }
}

fn porcentaje(p: f64) -> i64 {
    p.round() as i64
}

pub(crate) fn cifra(p: Option<f64>, sin: &str) -> String {
    p.map_or_else(|| sin.to_string(), |p| format!("{} %", porcentaje(p)))
}

/// "5 puntos más que", "1 punto menos que" o "igual que".
pub(crate) fn cambio(ahora: f64, antes: f64) -> String {
    let dif = porcentaje(ahora) - porcentaje(antes);
    let puntos = |n: i64| format!("{n} {}", if n == 1 { "punto" } else { "puntos" });
    match dif {
        0 => "igual que".to_string(),
        d if d > 0 => format!("{} más que", puntos(d)),
        d => format!("{} menos que", puntos(-d)),
    }
}

/// Une con comas y una "y" final: "A, B y C".
fn enumerar(partes: &[String]) -> String {
    match partes {
        [] => String::new(),
        [una] => una.clone(),
        [antes @ .., ultima] => format!("{} y {ultima}", antes.join(", ")),
    }
}

// ---------------------------------------------------------------- Piezas del HTML

fn documento(asunto: &str, previa: &str, cuerpo: &str, pie: &str) -> String {
    format!(
        r#"<!doctype html>
<html lang="es" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>{titulo}</title>
<style>
  body {{ margin:0; padding:0; background:{CHAROLA}; }}
  a {{ color:{IMPRESA}; }}
  @media (max-width: 480px) {{
    .k-hoja {{ padding:20px 16px !important; }}
    .k-margen {{ width:58px !important; }}
    .k-resumen {{ font-size:20px !important; }}
    .k-boton a {{ display:block !important; }}
    .k-persona-barra {{ display:none !important; }}
  }}
</style>
</head>
<body style="margin:0;padding:0;background:{CHAROLA};">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:{CHAROLA};">{previa}&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:{CHAROLA};">
<tr><td align="center" style="padding:24px 12px 32px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">
{cuerpo}
<tr><td style="padding:20px 4px 0;font-family:{SANS};font-size:13px;line-height:20px;color:{TINTA2};">{pie}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
"#,
        titulo = escapar(asunto),
        previa = escapar(previa),
    )
}

/// La marca como texto y, a la derecha, la fecha tecleada.
fn cabeza(registro: &str) -> String {
    format!(
        r#"<tr><td style="padding:0 4px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="font-family:{SANS};font-size:22px;line-height:28px;font-weight:700;letter-spacing:-0.01em;color:{IMPRESA};">Kairos</td>
<td align="right" style="font-family:{MONO};font-size:13px;line-height:28px;color:{TINTA2};">{registro}</td>
</tr></table>
</td></tr>"#
    )
}

fn hoja(contenido: &str) -> String {
    format!(
        r#"<tr><td class="k-hoja" style="background:{TARJETA};border:1px solid {REGLA};border-radius:6px;padding:28px 28px 32px;font-family:{SANS};color:{TINTA};">
{contenido}
</td></tr>"#
    )
}

fn frase(html: &str, abajo: u32) -> String {
    format!(
        r#"<p class="k-resumen" style="margin:0 0 {abajo}px;font-family:{SANS};font-size:22px;line-height:30px;font-weight:400;letter-spacing:-0.01em;color:{TINTA};">{html}</p>"#
    )
}

/// `href` ya escapado.
fn boton(texto: &str, href: &str) -> String {
    format!(
        r#"<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:28px;"><tr>
<td class="k-boton" style="border-radius:4px;background:{IMPRESA};">
<a href="{href}" style="display:inline-block;padding:12px 22px;font-family:{SANS};font-size:16px;line-height:20px;font-weight:700;color:{SOBRE};text-decoration:none;border-radius:4px;">{texto}</a>
</td></tr></table>"#
    )
}

/// Separador con pestaña y, dentro, las filas (tiras).
fn separador(pestana: &str, filas: &str, atrasadas: bool, arriba: u32) -> String {
    let (fondo, tinta) = if atrasadas {
        (AVISO_TINTE, AVISO)
    } else {
        (CHAROLA, TINTA)
    };
    format!(
        r#"<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:{arriba}px;">
<tr><td>
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="background:{fondo};border-radius:6px 6px 0 0;padding:8px 14px 6px;font-family:{SANS};font-size:15px;line-height:20px;font-weight:700;color:{tinta};">{pestana}</td>
</tr></table>
</td></tr>
<tr><td style="background:{fondo};border-radius:0 6px 6px 6px;padding:4px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:{ALZADA};border-radius:4px;">
{filas}
</table>
</td></tr>
</table>"#
    )
}

fn borde(primera: bool) -> String {
    if primera {
        String::new()
    } else {
        format!("border-top:1px solid {REGLA_SUAVE};")
    }
}

fn dato(html: &str) -> String {
    format!(
        r#"<div style="margin-top:2px;font-family:{SANS};font-size:14px;line-height:20px;color:{TINTA2};">{html}</div>"#
    )
}

/// Una tira: el margen tecleado (hora o fecha) y el título, con un dato opcional debajo.
fn tira(margen: &str, titulo: &str, dato_html: &str, primera: bool, color_margen: &str) -> String {
    let borde = borde(primera);
    let debajo = if dato_html.is_empty() {
        String::new()
    } else {
        dato(dato_html)
    };
    format!(
        r#"<tr>
<td class="k-margen" width="72" valign="top" style="{borde}width:72px;padding:12px 0 12px 14px;font-family:{MONO};font-size:13px;line-height:22px;color:{color_margen};">{margen}</td>
<td valign="top" style="{borde}padding:11px 14px 12px 8px;font-family:{SANS};font-size:17px;line-height:23px;font-weight:500;color:{TINTA};">{titulo}{debajo}</td>
</tr>"#
    )
}

/// Una tira sin margen (las de "Necesitan atención").
fn tira_sin_margen(titulo: &str, dato_html: &str, primera: bool) -> String {
    let borde = borde(primera);
    let debajo = dato(dato_html);
    format!(
        r#"<tr>
<td width="0" valign="top" style="{borde}width:0px;padding:0;font-size:0;font-family:{MONO};font-size:13px;line-height:22px;color:{TINTA2};"></td>
<td valign="top" style="{borde}padding:11px 14px 12px 14px;font-family:{SANS};font-size:17px;line-height:23px;font-weight:500;color:{TINTA};">{titulo}{debajo}</td>
</tr>"#
    )
}

fn mono(html: &str) -> String {
    format!(r#"<span style="font-family:{MONO};font-size:14px;">{html}</span>"#)
}

/// El pie: por qué te llega y el enlace para cambiar los avisos (`base` ya escapada).
fn pie(motivo: &str, base: &str) -> String {
    format!(
        r#"{motivo} <a href="{base}/cuenta#avisos" style="color:{IMPRESA};font-weight:700;text-decoration:underline;">Cambiar mis avisos</a><br><span style="color:{TINTA3};">Kairos · avisos automáticos, no respondas a este correo.</span>"#
    )
}

/// El final del texto plano: el enlace del botón y el pie.
fn final_texto(texto: &mut String, boton: &str, enlace: &str, motivo: &str, base: &str) {
    let _ = write!(
        texto,
        "\n{boton}: {enlace}\n\n--\n{motivo}\nCambiar mis avisos: {base}/cuenta#avisos\n"
    );
}

pub(crate) fn sin_barra(base: &str) -> &str {
    base.trim_end_matches('/')
}

// ---------------------------------------------------------------- Resumen del día

/// El resumen matutino; `hora_resumen` es la que eligió la persona (va en el pie).
pub fn resumen(r: &ResumenDia, hora_resumen: NaiveTime, base: &str) -> Correo {
    let base = sin_barra(base);
    let n_atr = r.atrasadas.len();
    let n_hoy = r.hoy.len();
    let atrasadas = cuenta(n_atr, "atrasada", "atrasadas");
    let pendientes = cuenta(n_hoy, "pendiente", "pendientes");
    let para_hoy = format!("{n_hoy} para hoy");

    let mut partes = Vec::new();
    if n_atr > 0 {
        partes.push(atrasadas.clone());
    }
    if n_hoy > 0 {
        partes.push(para_hoy.clone());
    }
    let que_trae = if partes.is_empty() {
        "nada pendiente".to_string()
    } else {
        partes.join(", ")
    };
    let asunto = format!("Kairos · Tu día — {}: {que_trae}", fecha_larga(r.fecha));

    let mut previa = match (n_atr > 0, n_hoy > 0) {
        (true, true) => format!("{atrasadas} y {para_hoy}."),
        (true, false) => format!("{atrasadas}."),
        (false, true) => format!("{para_hoy}."),
        (false, false) => "Nada pendiente.".to_string(),
    };
    if let Some((hora, titulo)) = r
        .hoy
        .iter()
        .find_map(|l| l.hora.as_ref().map(|h| (h, &l.titulo)))
    {
        let _ = write!(previa, " Lo primero, a las {hora}: {titulo}.");
    }

    let (frase_html, frase_texto) = match (n_atr > 0, n_hoy > 0) {
        (true, true) => (
            format!("Traes <strong>{atrasadas}</strong> y <strong>{pendientes}</strong> para hoy."),
            format!("Traes {atrasadas} y {pendientes} para hoy."),
        ),
        (true, false) => (
            format!("Traes <strong>{atrasadas}</strong>."),
            format!("Traes {atrasadas}."),
        ),
        (false, true) => (
            format!("Traes <strong>{pendientes}</strong> para hoy."),
            format!("Traes {pendientes} para hoy."),
        ),
        (false, false) => (
            "No traes nada pendiente.".to_string(),
            "No traes nada pendiente.".to_string(),
        ),
    };

    let mut contenido = frase(&frase_html, 0);
    let mut texto = format!("Kairos · {}\n\n{frase_texto}\n", fecha_larga(r.fecha));
    if n_atr > 0 {
        let filas: String = r
            .atrasadas
            .iter()
            .enumerate()
            .map(|(i, l)| {
                let cubre = l
                    .cubre_a
                    .as_ref()
                    .map_or(String::new(), |t| format!("Cubre a {}", escapar(t)));
                tira(
                    &format!("desde<br>{}", dia_numero(l.fecha)),
                    &escapar(&l.titulo),
                    &cubre,
                    i == 0,
                    AVISO,
                )
            })
            .collect();
        contenido.push_str(&separador(
            &format!("Atrasadas · {n_atr}"),
            &filas,
            true,
            24,
        ));
        let _ = write!(texto, "\nATRASADAS ({n_atr})\n");
        for l in &r.atrasadas {
            let cubre = l
                .cubre_a
                .as_ref()
                .map_or(String::new(), |t| format!(" · cubre a {t}"));
            let _ = writeln!(
                texto,
                "  · {} — {}{cubre}",
                l.titulo,
                desde(l.fecha, r.fecha)
            );
        }
    }
    if n_hoy > 0 {
        let filas: String = r
            .hoy
            .iter()
            .enumerate()
            .map(|(i, l)| {
                let margen = l.hora.as_deref().map_or("&nbsp;".to_string(), escapar);
                let titulo = match l.atraso {
                    Some((f, n)) => format!(
                        "{} · atrasada desde {} · {}",
                        escapar(&l.titulo),
                        fecha_corta(f),
                        fechas_sin_hacer(n)
                    ),
                    None => escapar(&l.titulo),
                };
                // Dentro de su plazo: el último día, bajo el título. Con atraso ya hay dato.
                let vence = match (l.atraso, l.vence) {
                    (None, Some(v)) => Some(format!("vence {}", dia_numero(v))),
                    _ => None,
                };
                let cubre = l
                    .cubre_a
                    .as_ref()
                    .map(|t| format!("Cubre a {}", escapar(t)));
                let dato: Vec<String> = cubre.into_iter().chain(vence).collect();
                tira(&margen, &titulo, &dato.join(" · "), i == 0, TINTA2)
            })
            .collect();
        let arriba = if n_atr > 0 { 28 } else { 24 };
        contenido.push_str(&separador(&format!("Hoy · {n_hoy}"), &filas, false, arriba));
        let _ = write!(texto, "\nHOY ({n_hoy})\n");
        for l in &r.hoy {
            let atraso = l.atraso.map_or(String::new(), |(f, n)| {
                format!(
                    " · atrasada desde {} · {}",
                    fecha_corta(f),
                    fechas_sin_hacer(n)
                )
            });
            let vence = match (l.atraso, l.vence) {
                (None, Some(v)) => format!(" · vence {}", dia_numero(v)),
                _ => String::new(),
            };
            let cubre = l
                .cubre_a
                .as_ref()
                .map_or(String::new(), |t| format!(" · cubre a {t}"));
            let _ = writeln!(
                texto,
                "  {:<5}  {}{atraso}{cubre}{vence}",
                l.hora.as_deref().unwrap_or(""),
                l.titulo
            );
        }
    }
    let enlace = format!("{base}/");
    contenido.push_str(&boton("Abrir Kairos", &escapar(&enlace)));

    let motivo = format!(
        "Te llega porque tienes el resumen del día a las {}.",
        hhmm(hora_resumen)
    );
    let cuerpo = cabeza(&fecha_corta(r.fecha)) + &hoja(&contenido);
    let html = documento(&asunto, &previa, &cuerpo, &pie(&motivo, &escapar(base)));
    final_texto(&mut texto, "Abrir Kairos", &enlace, &motivo, base);
    Correo {
        asunto,
        html,
        texto,
    }
}

/// "desde ayer", "desde el viernes" (6 días o menos) o "desde el 2 nov".
fn desde(fecha: NaiveDate, hoy: NaiveDate) -> String {
    match (hoy - fecha).num_days() {
        1 => "desde ayer".to_string(),
        2..=6 => format!("desde el {}", dia_largo(fecha)),
        _ => format!("desde el {}", dia_mes(fecha)),
    }
}

// ---------------------------------------------------------------- Asignación

/// Aviso de una actividad nueva (o reasignada) a tu cargo.
pub fn asignacion(a: &AvisoActividad, asignada_por: &str, base: &str) -> Correo {
    let base = sin_barra(base);
    let asunto = format!("Kairos · {asignada_por} te asignó «{}»", a.titulo);
    let cuando = match &a.hora {
        Some(h) => format!("{} · {h}", fecha_corta(a.fecha)),
        None => fecha_corta(a.fecha),
    };
    let a_las = a
        .hora
        .as_ref()
        .map(|h| format!(" a las {h}"))
        .unwrap_or_default();
    let previa = match cada(a.repeticion) {
        Some(c) => format!(
            "Empieza el {}{a_las} y se repite {c}.",
            fecha_completa(a.fecha)
        ),
        None => format!("Es el {}{a_las}.", fecha_completa(a.fecha)),
    };
    let enlace = format!("{base}/actividad/{}?fecha={}", a.serie_id, a.original);

    let fila = |etiqueta: &str, valor: &str, fuente: &str| {
        format!(
            r#"<tr><td style="padding:3px 16px 3px 0;font-family:{SANS};font-size:14px;line-height:20px;color:{TINTA2};">{etiqueta}</td><td style="padding:3px 0;font-family:{fuente};font-size:14px;line-height:20px;color:{TINTA};">{valor}</td></tr>"#
        )
    };
    let ficha = format!(
        r#"<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:24px;background:{CHAROLA};border-radius:6px;">
<tr><td style="padding:4px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:{ALZADA};border-radius:4px;">
<tr><td style="padding:16px 16px 4px;font-family:{SANS};font-size:19px;line-height:25px;font-weight:700;color:{TINTA};">{titulo}</td></tr>
<tr><td style="padding:8px 16px 16px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0">
{empieza}
{repite}
{asigno}
</table>
</td></tr>
</table>
</td></tr></table>"#,
        titulo = escapar(&a.titulo),
        empieza = fila("Empieza", &escapar(&cuando), MONO),
        repite = fila("Se repite", &escapar(a.repeticion), SANS),
        asigno = fila("Te la asignó", &escapar(asignada_por), SANS),
    );
    let contenido = frase(
        &format!(
            "<strong>{}</strong> te dejó una actividad a tu cargo.",
            escapar(asignada_por)
        ),
        0,
    ) + &ficha
        + &boton("Ver la actividad", &escapar(&enlace));
    let motivo = "Te llega porque tienes activados los avisos de asignación.";
    let cuerpo = cabeza(&fecha_corta(a.fecha)) + &hoja(&contenido);
    let html = documento(&asunto, &previa, &cuerpo, &pie(motivo, &escapar(base)));

    let mut texto = format!(
        "Kairos · {}\n\n{asignada_por} te dejó una actividad a tu cargo.\n\n",
        fecha_corta(a.fecha)
    );
    let _ = writeln!(texto, "  {}", a.titulo);
    let _ = writeln!(texto, "  Empieza:      {cuando}");
    let _ = writeln!(texto, "  Se repite:    {}", a.repeticion);
    let _ = writeln!(texto, "  Te la asignó: {asignada_por}");
    final_texto(&mut texto, "Ver la actividad", &enlace, motivo, base);
    Correo {
        asunto,
        html,
        texto,
    }
}

// ---------------------------------------------------------------- Ausencias

/// Un aviso de ausencia: una frase y un botón. `frase_html` ya escapada.
struct AvisoCorto<'a> {
    asunto: String,
    previa: String,
    frase_html: String,
    frase_texto: String,
    /// La fecha tecleada de la cabeza.
    registro: NaiveDate,
    boton: &'a str,
    /// Ruta dentro de Kairos (`/administracion#ausencias`).
    ruta: &'a str,
}

const MOTIVO_AUSENCIAS: &str = "Te llega porque tienes activados los avisos de asignación.";

fn aviso_corto(a: AvisoCorto, base: &str) -> Correo {
    let base = sin_barra(base);
    let enlace = format!("{base}{}", a.ruta);
    let contenido = frase(&a.frase_html, 0) + &boton(a.boton, &escapar(&enlace));
    let cuerpo = cabeza(&fecha_corta(a.registro)) + &hoja(&contenido);
    let html = documento(
        &a.asunto,
        &a.previa,
        &cuerpo,
        &pie(MOTIVO_AUSENCIAS, &escapar(base)),
    );
    let mut texto = format!(
        "Kairos · {}\n\n{}\n",
        fecha_corta(a.registro),
        a.frase_texto
    );
    final_texto(&mut texto, a.boton, &enlace, MOTIVO_AUSENCIAS, base);
    Correo {
        asunto: a.asunto,
        html,
        texto,
    }
}

/// A quien decide: "Laura pidió ausencia del 5 al 16 de enero". Sin la nota de la solicitud.
pub fn solicitud_ausencia(nombre: &str, desde: NaiveDate, hasta: NaiveDate, base: &str) -> Correo {
    let periodo = periodo(desde, hasta);
    aviso_corto(
        AvisoCorto {
            asunto: format!("Kairos · {nombre} pidió ausencia {periodo}"),
            previa: "Apruébala o recházala en Administración.".to_string(),
            frase_html: format!(
                "<strong>{}</strong> pidió ausencia {periodo}.",
                escapar(nombre)
            ),
            frase_texto: format!("{nombre} pidió ausencia {periodo}."),
            registro: desde,
            boton: "Revisar la solicitud",
            ruta: "/administracion#ausencias",
        },
        base,
    )
}

/// A la persona: "Tu ausencia del 5 al 16 de enero fue aprobada" (o "no fue aprobada").
pub fn decision_ausencia(desde: NaiveDate, hasta: NaiveDate, aprobada: bool, base: &str) -> Correo {
    let frase = frase_decision(desde, hasta, aprobada);
    let previa = if aprobada {
        "Tus actividades quedan pausadas o las cubre alguien más."
    } else {
        "En Mi cuenta ves el motivo, si lo hay."
    };
    aviso_corto(
        AvisoCorto {
            asunto: format!("Kairos · {frase}"),
            previa: previa.to_string(),
            frase_html: format!("{frase}."),
            frase_texto: format!("{frase}."),
            registro: desde,
            boton: "Ver mis ausencias",
            ruta: "/cuenta#ausencias",
        },
        base,
    )
}

/// "Tu ausencia del 5 al 16 de enero fue aprobada" (o "no fue aprobada"), sin punto.
pub(crate) fn frase_decision(desde: NaiveDate, hasta: NaiveDate, aprobada: bool) -> String {
    let fue = if aprobada { "fue" } else { "no fue" };
    format!("Tu ausencia {} {fue} aprobada", periodo(desde, hasta))
}

/// "Cubrirás 2 actividades de Laura del 5 al 16 de enero", sin punto.
pub(crate) fn frase_suplencia(
    titular: &str,
    actividades: u32,
    desde: NaiveDate,
    hasta: NaiveDate,
) -> String {
    let actividades = cuenta(actividades as usize, "actividad", "actividades");
    format!(
        "Cubrirás {actividades} de {titular} {}",
        periodo(desde, hasta)
    )
}

/// A cada suplente: "Cubrirás 2 actividades de Laura del 5 al 16 de enero".
pub fn suplencia(
    titular: &str,
    actividades: u32,
    desde: NaiveDate,
    hasta: NaiveDate,
    base: &str,
) -> Correo {
    let frase_texto = frase_suplencia(titular, actividades, desde, hasta);
    let frase_html = frase_suplencia(&escapar(titular), actividades, desde, hasta);
    aviso_corto(
        AvisoCorto {
            asunto: format!("Kairos · {frase_texto}"),
            previa: format!("Las verás en Hoy con la línea «Cubre a {titular}»."),
            frase_html: format!("{frase_html}."),
            frase_texto: format!("{frase_texto}."),
            registro: desde,
            boton: "Abrir Kairos",
            ruta: "/",
        },
        base,
    )
}

// ---------------------------------------------------------------- Previo

/// Aviso `minutos` antes de una actividad con hora. `es_manana`: la actividad es del día
/// siguiente (un previo de las 23:55 para las 00:10) y la pestaña dice "Mañana".
pub fn previo(a: &AvisoActividad, minutos: u32, es_manana: bool, base: &str) -> Correo {
    let base = sin_barra(base);
    let asunto = match &a.hora {
        Some(h) => format!("Kairos · A las {h}: {}", a.titulo),
        None => format!("Kairos · En {minutos} min: {}", a.titulo),
    };
    let previa = match cada(a.repeticion) {
        Some(c) => format!("En {minutos} minutos. Se repite {c}."),
        None => format!("En {minutos} minutos."),
    };
    let (frase_html, frase_texto) = match &a.hora {
        Some(h) => (
            format!(
                r#"En {minutos} minutos, a las <strong style="font-family:{MONO};">{}</strong>, te toca:"#,
                escapar(h)
            ),
            format!("En {minutos} minutos, a las {h}, te toca:"),
        ),
        None => (
            format!("En {minutos} minutos te toca:"),
            format!("En {minutos} minutos te toca:"),
        ),
    };
    let margen = a.hora.as_deref().map_or("&nbsp;".to_string(), escapar);
    let enlace = format!("{base}/");
    let contenido = frase(&frase_html, 0)
        + &separador(
            if es_manana { "Mañana" } else { "Hoy" },
            &tira(
                &margen,
                &escapar(&a.titulo),
                &escapar(a.repeticion),
                true,
                TINTA2,
            ),
            false,
            20,
        )
        + &boton("Abrir Kairos", &escapar(&enlace));
    let motivo = format!(
        "Te llega porque pediste un aviso {minutos} minutos antes de cada actividad con hora."
    );
    let cuerpo = cabeza(&fecha_corta(a.fecha)) + &hoja(&contenido);
    let html = documento(&asunto, &previa, &cuerpo, &pie(&motivo, &escapar(base)));

    let mut texto = format!("Kairos · {}\n\n{frase_texto}\n\n", fecha_corta(a.fecha));
    let _ = writeln!(
        texto,
        "  {:<5}  {} ({})",
        a.hora.as_deref().unwrap_or(""),
        a.titulo,
        a.repeticion
    );
    final_texto(&mut texto, "Abrir Kairos", &enlace, &motivo, base);
    Correo {
        asunto,
        html,
        texto,
    }
}

// ---------------------------------------------------------------- Semanal

/// Resumen semanal: con un equipo es el del jefe; con varios, el de la administración (índice
/// con el porcentaje de cada equipo y luego una sección por equipo).
pub fn semanal(equipos: &[SemanalEquipo], base: &str) -> Correo {
    let base = sin_barra(base);
    // Todos los equipos comparten la semana; con la lista vacía sale un correo sin equipos.
    let (inicio, fin) = equipos
        .first()
        .map_or((NaiveDate::MIN, NaiveDate::MIN), |e| (e.desde, e.hasta));
    let lunes = fin.succ_opt().unwrap_or(fin);
    let (de, a) = extremos(inicio, fin, false);
    let (de_dia, a_dia) = extremos(inicio, fin, true);
    let uno = match equipos {
        [solo] => Some(solo),
        _ => None,
    };
    let asunto = match uno {
        Some(e) => format!("Kairos · {} — semana del {de} al {a}", e.equipo_nombre),
        None => format!(
            "Kairos · Tus {} equipos — semana del {de} al {a}",
            equipos.len()
        ),
    };
    let total_atencion: usize = equipos.iter().map(|e| e.atencion.len()).sum();
    let mut previa = match uno {
        Some(e) => frase_previa(e),
        None => {
            let partes: Vec<String> = equipos
                .iter()
                .map(|e| {
                    let corto = e
                        .equipo_nombre
                        .strip_prefix("Equipo ")
                        .unwrap_or(&e.equipo_nombre);
                    format!("{corto} {}", cifra(e.porcentaje, "sin datos"))
                })
                .collect();
            format!("{}.", enumerar(&partes))
        }
    };
    if total_atencion > 0 {
        let necesitan = if total_atencion == 1 {
            "actividad necesita"
        } else {
            "actividades necesitan"
        };
        let _ = write!(previa, " {total_atencion} {necesitan} atención.");
    }

    let enlace = format!("{base}/seguimiento/estadisticas?desde={inicio}&hasta={fin}");
    let semana_html = format!("del {} al {}", mono(&de_dia), mono(&a_dia));
    let subtitulo = |html: &str| {
        format!(
            r#"<p style="margin:0 0 6px;font-family:{SANS};font-size:15px;line-height:20px;font-weight:700;color:{TINTA2};">{html}</p>"#
        )
    };
    let mut contenido;
    let mut texto = format!(
        "Kairos · {}\nSemana del {de_dia} al {a_dia}\n\n",
        fecha_corta(lunes)
    );
    match uno {
        Some(e) => {
            contenido = subtitulo(&format!(
                "{} · semana {semana_html}",
                escapar(&e.equipo_nombre)
            ));
            contenido.push_str(&bloque_equipo(e, None));
            texto.push_str(&texto_equipo(&e.equipo_nombre, e));
            texto.push('\n');
        }
        None => {
            contenido = subtitulo(&format!("Semana {semana_html}"));
            let n = equipos.len();
            contenido.push_str(&frase(
                &format!("Así les fue a tus <strong>{n} equipos</strong> la semana pasada."),
                0,
            ));
            contenido.push_str(&indice(equipos));
            let _ = writeln!(texto, "Así les fue a tus {n} equipos la semana pasada.");
            for e in equipos {
                let _ = writeln!(
                    texto,
                    "  {:<18}{}",
                    e.equipo_nombre,
                    cifra(e.porcentaje, "sin datos")
                );
            }
            for (i, e) in equipos.iter().enumerate() {
                contenido.push_str(&bloque_equipo(e, Some(if i == 0 { 32 } else { 40 })));
                texto.push('\n');
                texto.push_str(&texto_equipo(&e.equipo_nombre.to_uppercase(), e));
                texto.push('\n');
            }
        }
    }
    contenido.push_str(&boton("Ver estadísticas", &escapar(&enlace)));
    let motivo = if uno.is_some() {
        "Te llega cada lunes porque tienes activado el resumen semanal del equipo."
    } else {
        "Te llega cada lunes porque tienes activado el resumen semanal de los equipos."
    };
    let cuerpo = cabeza(&fecha_corta(lunes)) + &hoja(&contenido);
    let html = documento(&asunto, &previa, &cuerpo, &pie(motivo, &escapar(base)));
    final_texto(&mut texto, "Ver estadísticas", &enlace, motivo, base);
    Correo {
        asunto,
        html,
        texto,
    }
}

/// La frase del texto previo de un equipo (sin la parte de "necesitan atención").
fn frase_previa(e: &SemanalEquipo) -> String {
    match (e.porcentaje, e.porcentaje_anterior) {
        (Some(p), Some(antes)) => format!(
            "El equipo cumplió el {} %, {} la semana anterior.",
            porcentaje(p),
            cambio(p, antes)
        ),
        (Some(p), None) => format!("El equipo cumplió el {} %.", porcentaje(p)),
        (None, _) => "El equipo no tuvo actividades que contar esta semana.".to_string(),
    }
}

/// La frase con el porcentaje y la comparación, en HTML.
fn frase_equipo(e: &SemanalEquipo) -> String {
    match (e.porcentaje, e.porcentaje_anterior) {
        (Some(p), Some(antes)) => format!(
            "El equipo cumplió el <strong>{} %</strong>, {} la semana anterior ({} %).",
            porcentaje(p),
            cambio(p, antes),
            porcentaje(antes)
        ),
        (Some(p), None) => format!("El equipo cumplió el <strong>{} %</strong>.", porcentaje(p)),
        (None, _) => "El equipo no tuvo actividades que contar esta semana.".to_string(),
    }
}

fn indice(equipos: &[SemanalEquipo]) -> String {
    let filas: Vec<String> = equipos
        .iter()
        .enumerate()
        .map(|(i, e)| {
            let borde = borde(i == 0);
            format!(
                r#"<tr><td style="padding:10px 0;{borde}font-family:{SANS};font-size:16px;line-height:22px;color:{TINTA};">{nombre}</td><td align="right" style="padding:10px 0;{borde}font-family:{MONO};font-size:15px;font-weight:700;color:{TINTA};">{cifra}</td></tr>"#,
                nombre = escapar(&e.equipo_nombre),
                cifra = cifra(e.porcentaje, "—"),
            )
        })
        .collect();
    format!(
        r#"<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:18px;border-top:1px solid {REGLA};border-bottom:1px solid {REGLA};">
{}
</table>"#,
        filas.join("\n")
    )
}

/// La sección de un equipo; con `arriba`, lleva su nombre como título (correo de varios).
fn bloque_equipo(e: &SemanalEquipo, arriba: Option<u32>) -> String {
    let mut html = String::new();
    if let Some(arriba) = arriba {
        let _ = write!(
            html,
            r#"<h2 style="margin:{arriba}px 0 10px;padding-top:16px;border-top:2px solid {REGLA_FUERTE};font-family:{SANS};font-size:20px;line-height:26px;font-weight:700;color:{TINTA};">{}</h2>"#,
            escapar(&e.equipo_nombre)
        );
    }
    html.push_str(&frase(&frase_equipo(e), 0));
    if !e.personas.is_empty() {
        let filas: String = e
            .personas
            .iter()
            .enumerate()
            .map(|(i, p)| fila_persona(p, i == 0))
            .collect();
        html.push_str(&separador(
            "Por persona, de peor a mejor",
            &filas,
            false,
            24,
        ));
    }
    if !e.atencion.is_empty() {
        let filas: String = e
            .atencion
            .iter()
            .enumerate()
            .map(|(i, l)| {
                tira_sin_margen(
                    &escapar(&l.titulo),
                    &format!("{} · {}", escapar(&l.responsable), motivo_html(l.motivo)),
                    i == 0,
                )
            })
            .collect();
        html.push_str(&separador(
            &format!("Necesitan atención · {}", e.atencion.len()),
            &filas,
            false,
            24,
        ));
    }
    if !e.ausencias.is_empty() {
        let filas: String = e
            .ausencias
            .iter()
            .enumerate()
            .map(|(i, a)| {
                tira_sin_margen(
                    &escapar(&a.nombre),
                    &escapar(&periodo(a.desde, a.hasta)),
                    i == 0,
                )
            })
            .collect();
        html.push_str(&separador(
            &format!("Ausencias de esta semana · {}", e.ausencias.len()),
            &filas,
            false,
            24,
        ));
    }
    html
}

/// Lo lleno es el porcentaje, en tinta de sello; sin datos, una barra punteada.
fn barra(p: Option<f64>) -> String {
    match p {
        None => format!(
            r#"<table role="presentation" width="120" cellpadding="0" cellspacing="0" border="0" style="width:120px;"><tr><td style="height:10px;border:1px dashed {REGLA_FUERTE};border-radius:2px;font-size:0;line-height:0;">&nbsp;</td></tr></table>"#
        ),
        Some(p) => {
            let lleno = (118.0 * p.clamp(0.0, 100.0) / 100.0).round() as i64;
            format!(
                r#"<table role="presentation" width="120" cellpadding="0" cellspacing="0" border="0" style="width:120px;border:1px solid {EXITO};border-radius:2px;"><tr><td width="{lleno}" style="width:{lleno}px;height:10px;background:{EXITO};font-size:0;line-height:0;">&nbsp;</td><td style="height:10px;background:{CAMPO};font-size:0;line-height:0;">&nbsp;</td></tr></table>"#
            )
        }
    }
}

fn estado_persona(p: &LineaPersona) -> String {
    if p.sin_resolver > 0 {
        let n = p.sin_resolver as usize;
        format!(
            r#"<span style="color:{AVISO};font-weight:700;">{}</span>"#,
            cuenta(n, "atrasada", "atrasadas")
        )
    } else if p.porcentaje.is_none() {
        format!(r#"<span style="color:{TINTA3};">sin datos</span>"#)
    } else {
        format!(r#"<span style="color:{TINTA3};">al día</span>"#)
    }
}

fn fila_persona(p: &LineaPersona, primera: bool) -> String {
    let borde = borde(primera);
    format!(
        r#"<tr>
<td valign="middle" style="{borde}padding:11px 8px 11px 14px;font-family:{SANS};font-size:16px;line-height:22px;font-weight:500;color:{TINTA};">{nombre}<div style="font-family:{SANS};font-size:14px;line-height:20px;font-weight:400;">{estado}</div></td>
<td class="k-persona-barra" valign="middle" width="128" style="{borde}width:128px;padding:11px 8px;">{barra}</td>
<td valign="middle" align="right" width="60" style="{borde}width:60px;padding:11px 14px 11px 4px;font-family:{MONO};font-size:15px;line-height:22px;font-weight:700;color:{TINTA};">{cifra}</td>
</tr>"#,
        nombre = escapar(&p.nombre),
        estado = estado_persona(p),
        barra = barra(p.porcentaje),
        cifra = cifra(p.porcentaje, "—"),
    )
}

fn motivo_html(m: MotivoAtencion) -> String {
    match m {
        MotivoAtencion::SinResolverDesde(f) => {
            format!("atrasada desde el {}", mono(&fecha_corta(f)))
        }
        otro => motivo_texto(otro),
    }
}

fn motivo_texto(m: MotivoAtencion) -> String {
    match m {
        MotivoAtencion::SinResolverDesde(f) => format!("atrasada desde el {}", fecha_corta(f)),
        MotivoAtencion::Omitida(n) => format!("omitida {}", veces(n)),
        MotivoAtencion::Tarde(n) => format!("terminada tarde {}", veces(n)),
    }
}

/// La sección de un equipo en texto plano (sin salto final).
fn texto_equipo(titulo: &str, e: &SemanalEquipo) -> String {
    let mut t = format!("{titulo}\n");
    match (e.porcentaje, e.porcentaje_anterior) {
        (Some(p), Some(antes)) => {
            let _ = write!(
                t,
                "Cumplimiento {} % (semana anterior {} %)",
                porcentaje(p),
                porcentaje(antes)
            );
        }
        (Some(p), None) => {
            let _ = write!(t, "Cumplimiento {} %", porcentaje(p));
        }
        (None, _) => t.push_str("Cumplimiento sin datos"),
    }
    if !e.personas.is_empty() {
        t.push_str("\n\nPOR PERSONA, DE PEOR A MEJOR");
        for p in &e.personas {
            let _ = write!(
                t,
                "\n  {:<16}{:>10}",
                p.nombre,
                cifra(p.porcentaje, "sin datos")
            );
            if p.sin_resolver > 0 {
                let n = p.sin_resolver as usize;
                let _ = write!(t, "   {}", cuenta(n, "atrasada", "atrasadas"));
            }
        }
    }
    if !e.atencion.is_empty() {
        let _ = write!(t, "\n\nNECESITAN ATENCIÓN ({})", e.atencion.len());
        for l in &e.atencion {
            t.push_str(&linea_atencion(l));
        }
    }
    if !e.ausencias.is_empty() {
        let _ = write!(t, "\n\nAUSENCIAS DE ESTA SEMANA ({})", e.ausencias.len());
        for a in &e.ausencias {
            t.push_str(&linea_ausencia(a));
        }
    }
    t
}

fn linea_ausencia(a: &AusenciaSemana) -> String {
    format!("\n  · {} — {}", a.nombre, periodo(a.desde, a.hasta))
}

fn linea_atencion(l: &LineaAtencion) -> String {
    format!(
        "\n  · {} ({}) — {}",
        l.titulo,
        l.responsable,
        motivo_texto(l.motivo)
    )
}

// ---------------------------------------------------------------- Prueba

/// El correo de prueba: confirma que llega y lista los avisos activados (`rol` decide si el
/// semanal cuenta: un miembro no lo tiene).
pub fn prueba(p: &Preferencias, rol: Rol, base: &str) -> Correo {
    let base = sin_barra(base);
    let asunto = "Kairos · Correo de prueba".to_string();
    // (nombre, cuándo en HTML, cuándo en texto)
    let mut activos: Vec<(&str, String, String)> = Vec::new();
    if p.resumen_activo {
        let h = hhmm(p.resumen_hora);
        activos.push((
            "Resumen del día",
            format!("a las {}", mono(&h)),
            format!("a las {h}"),
        ));
    }
    if p.asignacion_activo {
        let cuando = "en cuanto ocurra".to_string();
        activos.push(("Nueva asignación", cuando.clone(), cuando));
    }
    if p.previo_activo {
        let cuando = format!("{} minutos antes", p.previo_minutos);
        activos.push(("Antes de una actividad", cuando.clone(), cuando));
    }
    if p.semanal_equipo_activo && rol != Rol::Miembro {
        let h = hhmm(HORA_SEMANAL);
        activos.push((
            "Resumen semanal del equipo",
            format!("los lunes a las {}", mono(&h)),
            format!("los lunes a las {h}"),
        ));
    }
    let lista: String = if activos.is_empty() {
        format!(
            r#"<tr><td style="padding:10px 14px;font-family:{SANS};font-size:16px;line-height:22px;color:{TINTA};"><strong style="font-weight:500;">Ninguno por ahora</strong></td></tr>"#
        )
    } else {
        activos
            .iter()
            .enumerate()
            .map(|(i, (nombre, cuando, _))| {
                let borde = borde(i == 0);
                format!(
                    r#"<tr><td style="{borde}padding:10px 14px;font-family:{SANS};font-size:16px;line-height:22px;color:{TINTA};"><strong style="font-weight:500;">{nombre}</strong> <span style="color:{TINTA2};font-size:14px;">· {cuando}</span></td></tr>"#
                )
            })
            .collect()
    };
    let enlace = format!("{base}/cuenta#avisos");
    let contenido = frase(
        "Si lees esto, tus avisos de Kairos llegan bien a este correo.",
        12,
    ) + &format!(
        r#"<p style="margin:0;font-family:{SANS};font-size:16px;line-height:24px;color:{TINTA2};">Lo pediste desde Mi cuenta. Si lo encontraste en spam o en promociones, márcalo como correo normal para que los siguientes lleguen a tu bandeja.</p>"#
    ) + &separador("Tienes activados", &lista, false, 24)
        + &boton("Abrir Mi cuenta", &escapar(&enlace));
    let motivo = "Este correo lo pediste tú; no se repite solo.";
    let cuerpo = cabeza("") + &hoja(&contenido);
    let html = documento(
        &asunto,
        "Tus avisos llegan bien a este correo.",
        &cuerpo,
        &pie(motivo, &escapar(base)),
    );

    let mut texto = String::from(
        "Kairos

Si lees esto, tus avisos de Kairos llegan bien a este correo.

Lo pediste desde Mi cuenta. Si lo encontraste en spam o en promociones,
márcalo como correo normal para que los siguientes lleguen a tu bandeja.

TIENES ACTIVADOS
",
    );
    if activos.is_empty() {
        texto.push_str("  · Ninguno por ahora\n");
    }
    for (nombre, _, cuando) in &activos {
        let _ = writeln!(texto, "  · {nombre}, {cuando}");
    }
    final_texto(&mut texto, "Abrir Mi cuenta", &enlace, motivo, base);
    Correo {
        asunto,
        html,
        texto,
    }
}
