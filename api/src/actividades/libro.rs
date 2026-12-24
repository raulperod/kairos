//! Libro de Excel (.xlsx) del reporte de un periodo: hoja "Actividades" (una fila por fecha)
//! y hoja "Resumen" (encabezado, totales y lo que cada persona cubrió como suplente).

use super::estadisticas::Resumen;
use super::seguimiento::{FilaSeguimiento, Reporte};
use super::vista::SituacionItem;
use crate::error::{ErrorApi, Resultado};
use chrono::{Datelike, NaiveDate, NaiveTime, Timelike};
use rust_xlsxwriter::{ExcelDateTime, Format, Workbook, Worksheet, XlsxError};

/// Columnas de la hoja "Actividades" con su ancho, en orden.
const COLUMNAS: [(&str, f64); 12] = [
    ("Actividad", 40.0),
    ("Fecha original", 14.0),
    ("Fecha efectiva", 14.0),
    ("A cargo de", 22.0),
    ("Equipo", 20.0),
    ("Categoría", 20.0),
    ("Prioridad", 10.0),
    ("Estado", 12.0),
    ("Terminada", 17.0),
    ("A tiempo", 10.0),
    ("Motivo", 30.0),
    ("Comentario", 40.0),
];

/// Formato de las fechas.
const FORMATO_FECHA: &str = "dd/mm/yyyy";
/// Formato de la fecha y hora de "Terminada".
const FORMATO_FECHA_HORA: &str = "dd/mm/yyyy hh:mm";

/// "kairos-2026-11-01-a-2026-11-30.xlsx"
pub fn nombre_archivo(desde: NaiveDate, hasta: NaiveDate) -> String {
    format!("kairos-{desde}-a-{hasta}.xlsx")
}

/// El libro del reporte, listo para descargar. Todo texto se escribe como texto (nunca
/// como fórmula).
pub fn libro(reporte: &Reporte) -> Resultado<Vec<u8>> {
    let mut libro = Workbook::new();
    let formatos = Formatos::nuevos();
    actividades(libro.add_worksheet(), &reporte.filas, &formatos)?;
    resumen(libro.add_worksheet(), reporte, &formatos)?;
    libro.save_to_buffer().map_err(interno)
}

/// Los formatos que comparten las dos hojas.
struct Formatos {
    negrita: Format,
    fecha: Format,
    fecha_hora: Format,
    porcentaje: Format,
}

impl Formatos {
    fn nuevos() -> Formatos {
        Formatos {
            negrita: Format::new().set_bold(),
            fecha: Format::new().set_num_format(FORMATO_FECHA),
            fecha_hora: Format::new().set_num_format(FORMATO_FECHA_HORA),
            porcentaje: Format::new().set_num_format("0%"),
        }
    }
}

/// Hoja "Actividades": encabezado en negrita y fijo, autofiltro y una fila por fecha.
fn actividades(hoja: &mut Worksheet, filas: &[FilaSeguimiento], f: &Formatos) -> Resultado<()> {
    hoja.set_name("Actividades").map_err(interno)?;
    for (col, (titulo, ancho)) in (0u16..).zip(COLUMNAS) {
        hoja.write_string_with_format(0, col, titulo, &f.negrita)
            .map_err(interno)?;
        hoja.set_column_width(col, ancho).map_err(interno)?;
    }
    hoja.set_freeze_panes(1, 0).map_err(interno)?;
    let mut ultima = 0;
    for (r, fila) in (1u32..).zip(filas) {
        escribir_fila(hoja, r, fila, f)?;
        ultima = r;
    }
    // Doce columnas: el índice de la última cabe en `u16`.
    let ultima_col = (COLUMNAS.len() - 1) as u16;
    hoja.autofilter(0, 0, ultima, ultima_col).map_err(interno)?;
    Ok(())
}

/// Una fila de la hoja "Actividades"; lo que falta queda vacío.
fn escribir_fila(
    hoja: &mut Worksheet,
    r: u32,
    fila: &FilaSeguimiento,
    f: &Formatos,
) -> Resultado<()> {
    hoja.write_string(r, 0, &fila.titulo).map_err(interno)?;
    hoja.write_datetime_with_format(r, 1, fecha_excel(fila.fecha_original)?, &f.fecha)
        .map_err(interno)?;
    hoja.write_datetime_with_format(r, 2, fecha_excel(fila.fecha_efectiva)?, &f.fecha)
        .map_err(interno)?;
    hoja.write_string(r, 3, fila.a_cargo.texto())
        .map_err(interno)?;
    let textos = [
        (4, fila.equipo_nombre.as_deref()),
        (5, fila.categoria.as_ref().map(|c| c.nombre.as_str())),
        (6, Some(prioridad(&fila.prioridad))),
        (7, Some(estado(fila))),
        (9, a_tiempo(fila.a_tiempo)),
        (10, fila.motivo.as_deref()),
        (11, fila.comentario.as_deref()),
    ];
    for (col, texto) in textos {
        if let Some(texto) = texto {
            hoja.write_string(r, col, texto).map_err(interno)?;
        }
    }
    if let Some(dia) = fila.completada_el {
        let fecha = fecha_excel(dia)?;
        // Una hora que no se puede leer no tumba el reporte: se escribe solo la fecha.
        let hora = fila
            .completada_hora
            .as_deref()
            .and_then(|h| NaiveTime::parse_from_str(h, "%H:%M").ok());
        match hora {
            Some(hora) => {
                let momento = fecha
                    .and_hms(hora_excel(hora.hour())?, minuto_excel(hora.minute())?, 0)
                    .map_err(interno)?;
                hoja.write_datetime_with_format(r, 8, momento, &f.fecha_hora)
                    .map_err(interno)?;
            }
            None => {
                hoja.write_datetime_with_format(r, 8, fecha, &f.fecha)
                    .map_err(interno)?;
            }
        }
    }
    Ok(())
}

/// Hoja "Resumen": etiqueta y valor, una por fila.
fn resumen(hoja: &mut Worksheet, reporte: &Reporte, f: &Formatos) -> Resultado<()> {
    hoja.set_name("Resumen").map_err(interno)?;
    hoja.set_column_width(0, 20).map_err(interno)?;
    hoja.set_column_width(1, 50).map_err(interno)?;
    let e = &reporte.encabezado;
    let filtros = if e.filtros.is_empty() {
        "Ninguno".to_string()
    } else {
        e.filtros.join("; ")
    };
    let textos = [
        (
            "Periodo",
            format!("{} al {}", dd_mm_aaaa(e.desde), dd_mm_aaaa(e.hasta)),
        ),
        ("De quién", e.de_quien.clone()),
        ("Filtros de la lista", filtros),
        ("Generado", e.generado.clone()),
    ];
    let mut r = 0;
    for (etiqueta, valor) in textos {
        hoja.write_string_with_format(r, 0, etiqueta, &f.negrita)
            .map_err(interno)?;
        hoja.write_string(r, 1, valor).map_err(interno)?;
        r += 1;
    }
    let mut r = cifras(hoja, r, &reporte.estadisticas.total, f)?;
    // Debajo, una línea "Como suplente" por persona que cubrió a alguien, con sus cifras.
    for persona in &reporte.estadisticas.por_persona {
        let Some(cubierto) = &persona.como_suplente else {
            continue;
        };
        r += 1;
        hoja.write_string_with_format(r, 0, "Como suplente", &f.negrita)
            .map_err(interno)?;
        hoja.write_string(r, 1, &persona.nombre).map_err(interno)?;
        r = cifras(hoja, r + 1, cubierto, f)?;
    }
    Ok(())
}

/// Las cifras de un resumen desde la fila `r`, una por fila, y su cumplimiento; devuelve la
/// fila que sigue.
fn cifras(hoja: &mut Worksheet, mut r: u32, resumen: &Resumen, f: &Formatos) -> Resultado<u32> {
    let cifras = [
        ("Esperadas", resumen.esperadas),
        ("Completadas", resumen.completadas),
        ("A tiempo", resumen.a_tiempo),
        ("Tarde", resumen.tarde),
        ("Omitidas", resumen.omitidas),
        ("Sin resolver", resumen.sin_resolver),
    ];
    for (etiqueta, valor) in cifras {
        hoja.write_string_with_format(r, 0, etiqueta, &f.negrita)
            .map_err(interno)?;
        hoja.write_number(r, 1, valor).map_err(interno)?;
        r += 1;
    }
    hoja.write_string_with_format(r, 0, "Cumplimiento", &f.negrita)
        .map_err(interno)?;
    match resumen.porcentaje {
        Some(p) => hoja.write_number_with_format(r, 1, p, &f.porcentaje),
        None => hoja.write_string(r, 1, "Sin datos"),
    }
    .map_err(interno)?;
    Ok(r + 1)
}

/// Completada, Omitida, Atrasada, Sin resolver o Pendiente; "Pospuesta" si está pospuesta sin
/// resolver.
fn estado(fila: &FilaSeguimiento) -> &'static str {
    match fila.situacion {
        SituacionItem::Completada => "Completada",
        SituacionItem::Omitida => "Omitida",
        _ if fila.pospuesta => "Pospuesta",
        SituacionItem::Atrasada => "Atrasada",
        SituacionItem::SinResolver => "Sin resolver",
        SituacionItem::Pendiente => "Pendiente",
    }
}

/// "A tiempo", "Tarde" o nada.
fn a_tiempo(valor: Option<bool>) -> Option<&'static str> {
    valor.map(|a_tiempo| if a_tiempo { "A tiempo" } else { "Tarde" })
}

/// Alta, Media o Baja; otro valor se deja tal cual.
fn prioridad(valor: &str) -> &str {
    match valor {
        "alta" => "Alta",
        "media" => "Media",
        "baja" => "Baja",
        otro => otro,
    }
}

/// "01/11/2026"
fn dd_mm_aaaa(fecha: NaiveDate) -> String {
    format!("{:02}/{:02}/{}", fecha.day(), fecha.month(), fecha.year())
}

/// La fecha como fecha de Excel (sin hora).
fn fecha_excel(fecha: NaiveDate) -> Resultado<ExcelDateTime> {
    let fuera = |_| ErrorApi::Interno(format!("fecha fuera del rango de Excel: {fecha}"));
    let anio = u16::try_from(fecha.year()).map_err(fuera)?;
    let mes = u8::try_from(fecha.month()).map_err(fuera)?;
    let dia = u8::try_from(fecha.day()).map_err(fuera)?;
    ExcelDateTime::from_ymd(anio, mes, dia).map_err(interno)
}

fn hora_excel(hora: u32) -> Resultado<u16> {
    u16::try_from(hora).map_err(|e| ErrorApi::Interno(format!("hora inválida: {e}")))
}

fn minuto_excel(minuto: u32) -> Resultado<u8> {
    u8::try_from(minuto).map_err(|e| ErrorApi::Interno(format!("minuto inválido: {e}")))
}

/// Un error de `rust_xlsxwriter` es un error interno.
fn interno(error: XlsxError) -> ErrorApi {
    ErrorApi::Interno(format!("libro de Excel: {error}"))
}
