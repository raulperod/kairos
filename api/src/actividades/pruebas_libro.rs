//! Pruebas del libro de Excel: se lee con `zip` y se buscan textos en sus XML.

use super::a_cargo::{ACargo, ResponsableSerie};
use super::estadisticas::{GrupoPersona, Resumen, estadisticas};
use super::filtros::Filtros;
use super::libro::*;
use super::pruebas_estadisticas::todas_las_personas;
use super::pruebas_vista::{ZONA, cargado, f, hoy};
use super::seguimiento::{EncabezadoReporte, FilaSeguimiento, Reporte};
use super::vista::{CategoriaItem, SituacionItem};
use std::io::{Cursor, Read};

/// Una fila pendiente de Ana con este título, del 5 de noviembre.
fn fila(titulo: &str) -> FilaSeguimiento {
    FilaSeguimiento {
        serie_id: 1,
        titulo: titulo.to_string(),
        fecha_original: f("2026-11-05"),
        fecha_efectiva: f("2026-11-05"),
        vence: f("2026-11-05"),
        plazo_dias: 1,
        hora: None,
        situacion: SituacionItem::Pendiente,
        a_tiempo: None,
        pospuesta: false,
        movida_por: None,
        a_cargo: ACargo::Personas(vec![ResponsableSerie {
            id: 7,
            nombre: "Ana".to_string(),
            equipo_id: Some(4),
        }]),
        equipo_nombre: Some("Operación".to_string()),
        categoria: Some(CategoriaItem {
            id: 2,
            nombre: "Mantenimiento".to_string(),
            color: "#336699".to_string(),
        }),
        prioridad: "alta".to_string(),
        completada_el: None,
        completada_hora: None,
        completada_por: None,
        motivo: None,
        comentario: None,
        serie_eliminada: false,
        cubre_a: None,
        cubierta_por_nombre: None,
        cubierta_por_mi: false,
        cubierta_por: None,
    }
}

/// Reporte de noviembre con estas filas; estadísticas de un periodo vacío.
fn reporte(filas: Vec<FilaSeguimiento>) -> Reporte {
    let filtros = Filtros {
        desde: f("2026-11-01"),
        hasta: f("2026-11-30"),
        texto: None,
        categoria: None,
        estado: None,
    };
    let c = cargado(&[], &[], &[]);
    Reporte {
        encabezado: EncabezadoReporte {
            de_quien: "Ana".to_string(),
            desde: filtros.desde,
            hasta: filtros.hasta,
            filtros: vec!["Texto: revisión".to_string(), "Estado: tarde".to_string()],
            generado: "13/11/2026 13:45".to_string(),
        },
        estadisticas: estadisticas(&c, &c, &todas_las_personas(c.series), &filtros, hoy(), ZONA),
        filas,
        descartadas: Vec::new(),
    }
}

/// El contenido de un archivo del libro.
fn parte(libro: &[u8], nombre: &str) -> String {
    let mut archivo = zip::ZipArchive::new(Cursor::new(libro)).expect("el libro no es un zip");
    let mut texto = String::new();
    archivo
        .by_name(nombre)
        .expect("falta la parte")
        .read_to_string(&mut texto)
        .expect("la parte no es UTF-8");
    texto
}

/// Los textos de `xl/sharedStrings.xml`, en orden.
fn textos(libro: &[u8]) -> Vec<String> {
    parte(libro, "xl/sharedStrings.xml")
        .split("<si>")
        .skip(1)
        .map(|si| {
            let inicio = si.find('>').map_or(0, |i| i + 1);
            let fin = si.find("</t>").unwrap_or(si.len());
            si[inicio..fin].to_string()
        })
        .collect()
}

/// Los textos de una fila (`r` desde 1) de una hoja: las celdas `t="s"`, por su índice en
/// `sharedStrings` (las de número se saltan).
fn textos_de_fila(libro: &[u8], hoja: &str, r: u32) -> Vec<String> {
    let xml = parte(libro, hoja);
    let todos = textos(libro);
    let inicio = xml.find(&format!("<row r=\"{r}\"")).expect("falta la fila");
    let fin = inicio + xml[inicio..].find("</row>").expect("fila sin cierre");
    xml[inicio..fin]
        .split("<c ")
        .skip(1)
        .filter(|celda| celda.contains("t=\"s\""))
        .map(|celda| {
            let v = &celda[celda.find("<v>").expect("celda sin valor") + 3..];
            let i: usize = v[..v.find("</v>").expect("valor sin cierre")]
                .parse()
                .expect("índice inválido");
            todos[i].clone()
        })
        .collect()
}

/// El valor de un atributo dentro de una etiqueta (`s="3"` -> `3`).
fn atributo<'a>(etiqueta: &'a str, nombre: &str) -> Option<&'a str> {
    let patron = format!("{nombre}=\"");
    let inicio = etiqueta.find(&patron)? + patron.len();
    let fin = inicio + etiqueta[inicio..].find('"')?;
    Some(&etiqueta[inicio..fin])
}

/// El interior de una sección del `styles.xml` (por ejemplo `cellXfs`).
fn seccion<'a>(estilos: &'a str, nombre: &str) -> &'a str {
    let inicio = estilos
        .find(&format!("<{nombre} "))
        .expect("falta la sección");
    let fin = inicio
        + estilos[inicio..]
            .find(&format!("</{nombre}>"))
            .expect("sección sin cierre");
    &estilos[inicio..fin]
}

/// El estilo de una celda: su `<xf>` de `cellXfs`, el código de su formato numérico (si es
/// personalizado) y el XML de su fuente. No depende de qué índice asigne la biblioteca.
struct Estilo {
    codigo_formato: Option<String>,
    fuente: String,
}

fn estilo_de_celda(libro: &[u8], hoja: &str, celda: &str) -> Estilo {
    let xml = parte(libro, hoja);
    let inicio = xml
        .find(&format!("<c r=\"{celda}\""))
        .expect("falta la celda");
    let etiqueta = &xml[inicio..inicio + xml[inicio..].find('>').unwrap()];
    let indice: usize = atributo(etiqueta, "s")
        .expect("la celda no tiene estilo")
        .parse()
        .unwrap();
    let estilos = parte(libro, "xl/styles.xml");
    let xf = seccion(&estilos, "cellXfs")
        .split("<xf ")
        .nth(indice + 1)
        .expect("no existe el xf");
    let xf = &xf[..xf.find('>').unwrap()];
    let id_formato: u32 = atributo(xf, "numFmtId").unwrap().parse().unwrap();
    let codigo_formato = estilos
        .split("<numFmt ")
        .skip(1)
        .find(|n| atributo(n, "numFmtId") == Some(&id_formato.to_string()))
        .map(|n| atributo(n, "formatCode").unwrap().to_string());
    let id_fuente: usize = atributo(xf, "fontId").unwrap().parse().unwrap();
    let fuente = seccion(&estilos, "fonts")
        .split("<font>")
        .nth(id_fuente + 1)
        .expect("no existe la fuente");
    let fuente = fuente[..fuente.find("</font>").unwrap_or(fuente.len())].to_string();
    Estilo {
        codigo_formato,
        fuente,
    }
}

#[test]
fn libro_empieza_con_pk_y_tiene_dos_hojas() {
    let libro = libro(&reporte(vec![fila("Revisión")])).unwrap();
    assert_eq!(&libro[..2], b"PK");
    let workbook = parte(&libro, "xl/workbook.xml");
    assert_eq!(workbook.matches("<sheet ").count(), 2);
    let actividades = workbook.find("name=\"Actividades\"").unwrap();
    let resumen = workbook.find("name=\"Resumen\"").unwrap();
    assert!(actividades < resumen);
}

#[test]
fn encabezados_en_orden() {
    let libro = libro(&reporte(vec![fila("Revisión")])).unwrap();
    assert_eq!(
        textos_de_fila(&libro, "xl/worksheets/sheet1.xml", 1),
        vec![
            "Actividad",
            "Fecha original",
            "Fecha efectiva",
            "A cargo de",
            "Equipo",
            "Categoría",
            "Prioridad",
            "Estado",
            "Terminada",
            "A tiempo",
            "Motivo",
            "Comentario",
        ]
    );
    let hoja = parte(&libro, "xl/worksheets/sheet1.xml");
    // Fila fija y autofiltro sobre las doce columnas.
    assert!(hoja.contains("state=\"frozen\""));
    assert!(hoja.contains("<autoFilter ref=\"A1:L2\""));
    // La primera fila de datos: las fechas como número (no texto) y lo demás como texto.
    assert_eq!(
        textos_de_fila(&libro, "xl/worksheets/sheet1.xml", 2),
        vec![
            "Revisión",
            "Ana",
            "Operación",
            "Mantenimiento",
            "Alta",
            "Pendiente"
        ]
    );
    // 5 de noviembre de 2026 es el día 46331 de Excel.
    assert_eq!(hoja.matches("<v>46331</v>").count(), 2);
}

#[test]
fn estado_pospuesta_terminada_y_a_tiempo() {
    let pospuesta = FilaSeguimiento {
        situacion: SituacionItem::Atrasada,
        pospuesta: true,
        motivo: Some("Sin acceso".to_string()),
        ..fila("Pospuesta")
    };
    let completada = FilaSeguimiento {
        situacion: SituacionItem::Completada,
        pospuesta: true,
        a_tiempo: Some(false),
        completada_el: Some(f("2026-11-06")),
        completada_hora: Some("09:30".to_string()),
        comentario: Some("Hecho".to_string()),
        prioridad: "baja".to_string(),
        ..fila("Completada")
    };
    let sin_hora = FilaSeguimiento {
        situacion: SituacionItem::Completada,
        a_tiempo: Some(true),
        completada_el: Some(f("2026-11-05")),
        prioridad: "media".to_string(),
        equipo_nombre: None,
        categoria: None,
        ..fila("Sin hora")
    };
    let omitida = FilaSeguimiento {
        situacion: SituacionItem::Omitida,
        ..fila("Omitida")
    };
    let libro = libro(&reporte(vec![pospuesta, completada, sin_hora, omitida])).unwrap();
    let hoja = "xl/worksheets/sheet1.xml";
    assert_eq!(
        textos_de_fila(&libro, hoja, 2),
        vec![
            "Pospuesta",
            "Ana",
            "Operación",
            "Mantenimiento",
            "Alta",
            "Pospuesta",
            "Sin acceso"
        ]
    );
    assert_eq!(
        textos_de_fila(&libro, hoja, 3),
        vec![
            "Completada",
            "Ana",
            "Operación",
            "Mantenimiento",
            "Baja",
            "Completada",
            "Tarde",
            "Hecho"
        ]
    );
    assert_eq!(
        textos_de_fila(&libro, hoja, 4),
        vec!["Sin hora", "Ana", "Media", "Completada", "A tiempo"]
    );
    assert_eq!(textos_de_fila(&libro, hoja, 5)[5], "Omitida");
    let xml = parte(&libro, hoja);
    // Terminada: 6 de noviembre a las 09:30 (46332 + 9.5/24) y el 5 solo como fecha.
    assert!(xml.contains("<v>46332.395833333336</v>"));
    assert_eq!(xml.matches("<v>46331</v>").count(), 2 * 4 + 1);
    let estilos = parte(&libro, "xl/styles.xml");
    assert!(estilos.contains("formatCode=\"dd/mm/yyyy\""));
    assert!(estilos.contains("formatCode=\"dd/mm/yyyy hh:mm\""));
}

#[test]
fn encabezado_de_detalle_en_negrita() {
    let libro = libro(&reporte(vec![fila("Revisión")])).unwrap();
    let hoja = "xl/worksheets/sheet1.xml";
    assert!(estilo_de_celda(&libro, hoja, "A1").fuente.contains("<b/>"));
    // Una celda de datos no es negrita.
    assert!(!estilo_de_celda(&libro, hoja, "B2").fuente.contains("<b/>"));
}

#[test]
fn hora_de_terminada_invalida_escribe_solo_la_fecha() {
    for hora in ["25:99", "xx"] {
        let invalida = FilaSeguimiento {
            situacion: SituacionItem::Completada,
            completada_el: Some(f("2026-11-06")),
            completada_hora: Some(hora.to_string()),
            ..fila("Hora rota")
        };
        let libro = libro(&reporte(vec![invalida])).expect("no debe fallar el reporte");
        let hoja = "xl/worksheets/sheet1.xml";
        let xml = parte(&libro, hoja);
        // Solo la fecha (46332), sin fracción de día, con el formato de fecha.
        assert!(xml.contains("<v>46332</v>"), "{hora}");
        let estilo = estilo_de_celda(&libro, hoja, "I2");
        assert_eq!(
            estilo.codigo_formato.as_deref(),
            Some("dd/mm/yyyy"),
            "{hora}"
        );
    }
}

#[test]
fn titulo_con_igual_es_texto_no_formula() {
    let libro = libro(&reporte(vec![fila("=1+1")])).unwrap();
    assert!(textos(&libro).contains(&"=1+1".to_string()));
    assert!(!parte(&libro, "xl/worksheets/sheet1.xml").contains("<f>"));
}

#[test]
fn acentos_y_enie_se_conservan() {
    let libro = libro(&reporte(vec![fila("Revisión del año: pingüino")])).unwrap();
    let todos = textos(&libro);
    assert!(todos.contains(&"Revisión del año: pingüino".to_string()));
    assert!(todos.contains(&"Categoría".to_string()));
}

#[test]
fn cero_filas_genera_solo_encabezado() {
    let libro = libro(&reporte(Vec::new())).unwrap();
    let hoja = parte(&libro, "xl/worksheets/sheet1.xml");
    assert!(hoja.contains("<row r=\"1\""));
    assert!(!hoja.contains("<row r=\"2\""));
    assert!(hoja.contains("<autoFilter ref=\"A1:L1\""));
}

#[test]
fn resumen_con_etiquetas_y_cifras() {
    let mut r = reporte(Vec::new());
    r.estadisticas.total.esperadas = 8;
    r.estadisticas.total.completadas = 6;
    r.estadisticas.total.a_tiempo = 5;
    r.estadisticas.total.tarde = 1;
    r.estadisticas.total.omitidas = 0;
    r.estadisticas.total.sin_resolver = 2;
    r.estadisticas.total.porcentaje = Some(0.75);
    let libro = libro(&r).unwrap();
    let hoja = "xl/worksheets/sheet2.xml";
    let esperado = [
        vec!["Periodo", "01/11/2026 al 30/11/2026"],
        vec!["De quién", "Ana"],
        vec!["Filtros de la lista", "Texto: revisión; Estado: tarde"],
        vec!["Generado", "13/11/2026 13:45"],
        vec!["Esperadas"],
        vec!["Completadas"],
        vec!["A tiempo"],
        vec!["Tarde"],
        vec!["Omitidas"],
        vec!["Sin resolver"],
        vec!["Cumplimiento"],
    ];
    for (i, fila) in esperado.iter().enumerate() {
        assert_eq!(textos_de_fila(&libro, hoja, i as u32 + 1), *fila);
    }
    let xml = parte(&libro, hoja);
    // Las cifras como número (sin `t="s"`) en la columna B, filas 5 a 10.
    for (r, cifra) in (5..).zip([8, 6, 5, 1, 0, 2]) {
        let celda = format!("<c r=\"B{r}\"><v>{cifra}</v></c>");
        assert!(xml.contains(&celda), "falta {celda}");
    }
    // Cumplimiento como número con formato de porcentaje.
    assert!(xml.contains("<v>0.75</v>"));
    let estilo = estilo_de_celda(&libro, hoja, "B11");
    assert_eq!(estilo.codigo_formato.as_deref(), Some("0%"));
    assert!(!textos(&libro).contains(&"Sin datos".to_string()));
    // Sin filtros dice "Ninguno".
    let mut r = reporte(Vec::new());
    r.encabezado.filtros.clear();
    let sin_filtros = super::libro::libro(&r).unwrap();
    assert_eq!(
        textos_de_fila(&sin_filtros, hoja, 3),
        vec!["Filtros de la lista", "Ninguno"]
    );
}

#[test]
fn porcentaje_none_dice_sin_datos() {
    let r = reporte(Vec::new());
    assert_eq!(r.estadisticas.total.porcentaje, None);
    let libro = libro(&r).unwrap();
    assert_eq!(
        textos_de_fila(&libro, "xl/worksheets/sheet2.xml", 11),
        vec!["Cumplimiento", "Sin datos"]
    );
}

#[test]
fn nombre_de_archivo() {
    assert_eq!(
        nombre_archivo(f("2026-11-01"), f("2026-11-30")),
        "kairos-2026-11-01-a-2026-11-30.xlsx"
    );
}

#[test]
fn estado_sin_resolver_y_atrasada_en_el_excel() {
    let sin_resolver = FilaSeguimiento {
        situacion: SituacionItem::SinResolver,
        ..fila("Vieja")
    };
    let atrasada = FilaSeguimiento {
        situacion: SituacionItem::Atrasada,
        ..fila("Reciente")
    };
    let libro = libro(&reporte(vec![sin_resolver, atrasada])).unwrap();
    let hoja = "xl/worksheets/sheet1.xml";
    assert_eq!(textos_de_fila(&libro, hoja, 2)[5], "Sin resolver");
    assert_eq!(textos_de_fila(&libro, hoja, 3)[5], "Atrasada");
}

/// Una persona de "por persona" con lo que cubrió como suplente, si cubrió algo.
fn persona(id: i64, nombre: &str, como_suplente: Option<Resumen>) -> GrupoPersona {
    GrupoPersona {
        id: Some(id),
        nombre: nombre.to_string(),
        color: None,
        resumen: Resumen::default(),
        como_suplente,
    }
}

#[test]
fn excel_incluye_linea_como_suplente() {
    let hoja = "xl/worksheets/sheet2.xml";
    // Sin suplencias, el resumen termina en "Cumplimiento" (fila 11).
    let mut r = reporte(Vec::new());
    r.estadisticas.por_persona = vec![persona(9, "Beto", None)];
    let sin = libro(&r).unwrap();
    assert!(!parte(&sin, hoja).contains("<row r=\"12\""));
    // Ana cubrió: debajo, su línea "Como suplente" con las mismas cifras que el total.
    let cubierto = Resumen {
        esperadas: 4,
        completadas: 3,
        a_tiempo: 2,
        tarde: 1,
        omitidas: 0,
        sin_resolver: 1,
        porcentaje: Some(0.75),
    };
    r.estadisticas.por_persona = vec![persona(7, "Ana", Some(cubierto)), persona(9, "Beto", None)];
    let con = libro(&r).unwrap();
    let esperado = [
        vec!["Como suplente", "Ana"],
        vec!["Esperadas"],
        vec!["Completadas"],
        vec!["A tiempo"],
        vec!["Tarde"],
        vec!["Omitidas"],
        vec!["Sin resolver"],
        vec!["Cumplimiento"],
    ];
    for (r, fila) in (13..).zip(esperado.iter()) {
        assert_eq!(textos_de_fila(&con, hoja, r), *fila, "fila {r}");
    }
    let xml = parte(&con, hoja);
    for (r, cifra) in (14..).zip([4, 3, 2, 1, 0, 1]) {
        let celda = format!("<c r=\"B{r}\"><v>{cifra}</v></c>");
        assert!(xml.contains(&celda), "falta {celda}");
    }
    assert_eq!(
        estilo_de_celda(&con, hoja, "B20").codigo_formato.as_deref(),
        Some("0%")
    );
    // Las etiquetas en negrita, como las del total.
    assert_eq!(
        estilo_de_celda(&con, hoja, "A13").fuente,
        estilo_de_celda(&con, hoja, "A5").fuente
    );
    assert!(!textos(&con).contains(&"Beto".to_string()));
}
