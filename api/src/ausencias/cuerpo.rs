//! Cuerpos de las rutas de ausencias, ya validados (sin comparar con hoy ni con la base: eso es
//! de `reglas` y de la ruta). `null` equivale a que el campo no venga.

use crate::actividades::cuerpo::fecha_estricta;
use crate::entrada::{
    CONTROL_DE_TEXTO_LARGO, MENSAJE_OBLIGATORIO, booleano_opcional, objeto, sin_control_salvo,
    solo_campos, texto_opcional, validacion,
};
use crate::error::Resultado;
use chrono::NaiveDate;
use serde_json::{Map, Value};

/// Longitud máxima de la nota y del motivo de rechazo, en caracteres.
pub const TEXTO_MAXIMO: usize = 500;

const MENSAJE_FECHA: &str = "La fecha debe tener el formato AAAA-MM-DD y existir en el calendario";
const MENSAJE_ID: &str = "Debe ser un número entero mayor a 0";
const MENSAJE_SUPLENCIAS: &str =
    "Las suplencias deben ser una lista de {serie_id, suplente_id} con números enteros";
const MENSAJE_SERIE_REPETIDA: &str = "Cada actividad lleva una sola suplente";

/// Cuerpo de `POST /api/ausencias` (sin `usuario_id`, que se lee antes con [`usuario_id`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NuevaAusencia {
    pub desde: NaiveDate,
    pub hasta: NaiveDate,
    pub nota: Option<String>,
    /// Pares `(serie_id, suplente_id)`, sin series repetidas.
    pub suplencias: Vec<(i64, i64)>,
}

/// Cuerpo de `PUT /api/ausencias/:id`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EdicionAusencia {
    pub version: i64,
    /// `None`: no cambia.
    pub desde: Option<NaiveDate>,
    pub hasta: Option<NaiveDate>,
    /// `None`: no cambia; `Some(None)`: se borra (vino `null` o vacía).
    pub nota: Option<Option<String>>,
    /// Cómo queda de hoy en adelante, completa y sin series repetidas.
    pub suplencias: Vec<(i64, i64)>,
    pub aprobar: bool,
}

/// Cuerpo de `POST /api/ausencias/:id/rechazar`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rechazo {
    pub version: i64,
    pub motivo: Option<String>,
}

/// `usuario_id` de `POST /api/ausencias`: entero mayor a 0.
pub fn usuario_id(cuerpo: &Value) -> Resultado<i64> {
    objeto(cuerpo)?;
    match cuerpo.get("usuario_id") {
        None | Some(Value::Null) => Err(validacion(MENSAJE_OBLIGATORIO, "usuario_id")),
        Some(valor) => valor
            .as_i64()
            .filter(|id| *id > 0)
            .ok_or_else(|| validacion(MENSAJE_ID, "usuario_id")),
    }
}

/// `POST /api/ausencias {usuario_id, desde, hasta, nota?, suplencias?}`.
pub fn nueva_ausencia(cuerpo: &Value) -> Resultado<NuevaAusencia> {
    let campos = objeto(cuerpo)?;
    solo_campos(
        campos,
        &["usuario_id", "desde", "hasta", "nota", "suplencias"],
    )?;
    let desde = fecha_requerida(campos, "desde")?;
    let hasta = fecha_requerida(campos, "hasta")?;
    let nota = texto_largo(cuerpo, "nota", "La nota")?;
    let suplencias = match campos.get("suplencias") {
        None | Some(Value::Null) => Vec::new(),
        Some(valor) => suplencias(valor)?,
    };
    Ok(NuevaAusencia {
        desde,
        hasta,
        nota,
        suplencias,
    })
}

/// `PUT /api/ausencias/:id {version, desde?, hasta?, nota?, suplencias, aprobar?}`.
pub fn edicion_ausencia(cuerpo: &Value) -> Resultado<EdicionAusencia> {
    let campos = objeto(cuerpo)?;
    solo_campos(
        campos,
        &["version", "desde", "hasta", "nota", "suplencias", "aprobar"],
    )?;
    let version = version(campos)?;
    let desde = fecha_opcional(campos, "desde")?;
    let hasta = fecha_opcional(campos, "hasta")?;
    let nota = if campos.contains_key("nota") {
        Some(texto_largo(cuerpo, "nota", "La nota")?)
    } else {
        None
    };
    let suplencias = match campos.get("suplencias") {
        None | Some(Value::Null) => return Err(validacion(MENSAJE_OBLIGATORIO, "suplencias")),
        Some(valor) => suplencias(valor)?,
    };
    let aprobar = booleano_opcional(cuerpo, "aprobar")?.unwrap_or(false);
    Ok(EdicionAusencia {
        version,
        desde,
        hasta,
        nota,
        suplencias,
        aprobar,
    })
}

/// `POST /api/ausencias/:id/rechazar {version, motivo?}`.
pub fn rechazo(cuerpo: &Value) -> Resultado<Rechazo> {
    let campos = objeto(cuerpo)?;
    solo_campos(campos, &["version", "motivo"])?;
    Ok(Rechazo {
        version: version(campos)?,
        motivo: texto_largo(cuerpo, "motivo", "El motivo")?,
    })
}

/// `POST /api/ausencias/:id/cancelar {version}`: la versión.
pub fn cancelacion(cuerpo: &Value) -> Resultado<i64> {
    let campos = objeto(cuerpo)?;
    solo_campos(campos, &["version"])?;
    version(campos)
}

/// `version`: entero mayor o igual a 0.
fn version(campos: &Map<String, Value>) -> Resultado<i64> {
    match campos.get("version").and_then(Value::as_i64) {
        Some(version) if version >= 0 => Ok(version),
        _ => Err(validacion(
            "La versión debe ser un número entero mayor o igual a 0",
            "version",
        )),
    }
}

fn fecha_requerida(campos: &Map<String, Value>, campo: &str) -> Resultado<NaiveDate> {
    fecha_opcional(campos, campo)?.ok_or_else(|| validacion(MENSAJE_OBLIGATORIO, campo))
}

fn fecha_opcional(campos: &Map<String, Value>, campo: &str) -> Resultado<Option<NaiveDate>> {
    match campos.get(campo) {
        None | Some(Value::Null) => Ok(None),
        Some(valor) => valor
            .as_str()
            .and_then(fecha_estricta)
            .map(Some)
            .ok_or_else(|| validacion(MENSAJE_FECHA, campo)),
    }
}

/// Nota o motivo: recortado, vacío es `None`, hasta [`TEXTO_MAXIMO`] caracteres y sin
/// caracteres de control salvo saltos de línea y tabuladores. `nombre` empieza el mensaje.
fn texto_largo(cuerpo: &Value, campo: &str, nombre: &str) -> Resultado<Option<String>> {
    match texto_opcional(cuerpo, campo)?.map(str::trim) {
        None | Some("") => Ok(None),
        Some(texto) if texto.chars().count() > TEXTO_MAXIMO => Err(validacion(
            &format!("{nombre} no puede tener más de 500 caracteres"),
            campo,
        )),
        Some(texto) if !sin_control_salvo(texto, CONTROL_DE_TEXTO_LARGO) => Err(validacion(
            &format!("{nombre} no puede tener caracteres de control"),
            campo,
        )),
        Some(texto) => Ok(Some(texto.to_string())),
    }
}

/// `[{serie_id, suplente_id}]` con ids mayores a 0 y sin series repetidas.
fn suplencias(valor: &Value) -> Resultado<Vec<(i64, i64)>> {
    let campo = "suplencias";
    let lista = valor
        .as_array()
        .ok_or_else(|| validacion(MENSAJE_SUPLENCIAS, campo))?;
    let mut pares: Vec<(i64, i64)> = Vec::with_capacity(lista.len());
    for elemento in lista {
        let par = elemento
            .as_object()
            .filter(|o| o.len() == 2)
            .and_then(|o| Some((id(o.get("serie_id")?)?, id(o.get("suplente_id")?)?)))
            .ok_or_else(|| validacion(MENSAJE_SUPLENCIAS, campo))?;
        if pares.iter().any(|(serie, _)| *serie == par.0) {
            return Err(validacion(MENSAJE_SERIE_REPETIDA, campo));
        }
        pares.push(par);
    }
    Ok(pares)
}

fn id(valor: &Value) -> Option<i64> {
    valor.as_i64().filter(|n| *n > 0)
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::error::ErrorApi;
    use serde_json::json;

    fn dia(a: i32, m: u32, d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(a, m, d).unwrap()
    }

    /// El campo del 422, o pánico si no lo es.
    fn campo<T: std::fmt::Debug>(r: Resultado<T>) -> String {
        match r {
            Err(ErrorApi::Validacion {
                campo: Some(campo), ..
            }) => campo,
            otro => panic!("se esperaba 422 con campo: {otro:?}"),
        }
    }

    fn mensaje<T: std::fmt::Debug>(r: Resultado<T>) -> String {
        match r {
            Err(ErrorApi::Validacion { mensaje, .. }) => mensaje,
            otro => panic!("se esperaba 422: {otro:?}"),
        }
    }

    #[test]
    fn nueva_completa_y_minima() {
        let cuerpo = json!({
            "usuario_id": 3, "desde": "2026-12-28", "hasta": "2027-01-05", "nota": "  Viaje  ",
            "suplencias": [{"serie_id": 11, "suplente_id": 4}, {"serie_id": 12, "suplente_id": 5}],
        });
        assert_eq!(usuario_id(&cuerpo), Ok(3));
        assert_eq!(
            nueva_ausencia(&cuerpo),
            Ok(NuevaAusencia {
                desde: dia(2026, 12, 28),
                hasta: dia(2027, 1, 5),
                nota: Some("Viaje".to_string()),
                suplencias: vec![(11, 4), (12, 5)],
            })
        );
        let minima = json!({"usuario_id": 3, "desde": "2026-12-28", "hasta": "2026-12-28",
            "nota": "", "suplencias": null});
        assert_eq!(
            nueva_ausencia(&minima),
            Ok(NuevaAusencia {
                desde: dia(2026, 12, 28),
                hasta: dia(2026, 12, 28),
                nota: None,
                suplencias: vec![],
            })
        );
    }

    #[test]
    fn campos_faltantes() {
        assert_eq!(campo(usuario_id(&json!({}))), "usuario_id");
        assert_eq!(campo(usuario_id(&json!({"usuario_id": 0}))), "usuario_id");
        assert_eq!(campo(usuario_id(&json!({"usuario_id": "3"}))), "usuario_id");
        assert_eq!(
            campo(nueva_ausencia(&json!({"hasta": "2026-12-28"}))),
            "desde"
        );
        assert_eq!(
            campo(nueva_ausencia(&json!({"desde": "2026-12-28"}))),
            "hasta"
        );
        assert_eq!(
            campo(edicion_ausencia(&json!({"suplencias": []}))),
            "version"
        );
        assert_eq!(
            campo(edicion_ausencia(&json!({"version": 0}))),
            "suplencias"
        );
        assert_eq!(campo(rechazo(&json!({}))), "version");
        assert_eq!(campo(cancelacion(&json!({"version": -1}))), "version");
        assert_eq!(
            campo(cancelacion(&json!({"version": 1, "motivo": "x"}))),
            "motivo"
        );
        assert_eq!(
            campo(nueva_ausencia(
                &json!({"desde": "2026-12-28", "hasta": "2026-12-28", "estado": "aprobada"})
            )),
            "estado"
        );
    }

    #[test]
    fn fechas_invalidas() {
        for mala in [
            json!("2026-02-30"),
            json!("28/12/2026"),
            json!("2026-1-5"),
            json!(20261228),
        ] {
            let cuerpo = json!({"desde": mala, "hasta": "2026-12-28"});
            assert_eq!(campo(nueva_ausencia(&cuerpo)), "desde", "{mala}");
            let cuerpo = json!({"version": 0, "hasta": mala, "suplencias": []});
            assert_eq!(campo(edicion_ausencia(&cuerpo)), "hasta", "{mala}");
        }
    }

    #[test]
    fn nota_de_501_caracteres() {
        let larga = "a".repeat(501);
        let cuerpo = json!({"desde": "2026-12-28", "hasta": "2026-12-28", "nota": larga});
        assert_eq!(campo(nueva_ausencia(&cuerpo)), "nota");
        assert_eq!(
            mensaje(nueva_ausencia(&cuerpo)),
            "La nota no puede tener más de 500 caracteres"
        );
        // 500 con espacios alrededor sí cabe.
        let justa = format!("  {}  ", "á".repeat(500));
        let cuerpo = json!({"desde": "2026-12-28", "hasta": "2026-12-28", "nota": justa});
        assert_eq!(
            nueva_ausencia(&cuerpo)
                .unwrap()
                .nota
                .unwrap()
                .chars()
                .count(),
            500
        );
        let motivo = json!({"version": 1, "motivo": "b".repeat(501)});
        assert_eq!(campo(rechazo(&motivo)), "motivo");
        let control = json!({"version": 1, "motivo": "uno\u{0007}dos"});
        assert_eq!(campo(rechazo(&control)), "motivo");
        let lineas = json!({"version": 1, "motivo": "uno\ndos"});
        assert_eq!(
            rechazo(&lineas),
            Ok(Rechazo {
                version: 1,
                motivo: Some("uno\ndos".to_string())
            })
        );
    }

    #[test]
    fn suplencias_repetidas_para_una_serie() {
        let cuerpo = json!({"desde": "2026-12-28", "hasta": "2026-12-28", "suplencias": [
            {"serie_id": 11, "suplente_id": 4}, {"serie_id": 11, "suplente_id": 5},
        ]});
        assert_eq!(campo(nueva_ausencia(&cuerpo)), "suplencias");
        assert_eq!(mensaje(nueva_ausencia(&cuerpo)), MENSAJE_SERIE_REPETIDA);
        let edicion = json!({"version": 2, "suplencias": [
            {"serie_id": 11, "suplente_id": 4}, {"serie_id": 11, "suplente_id": 4},
        ]});
        assert_eq!(campo(edicion_ausencia(&edicion)), "suplencias");
        // La misma suplente en varias series sí vale.
        let varias = json!({"version": 2, "suplencias": [
            {"serie_id": 11, "suplente_id": 4}, {"serie_id": 12, "suplente_id": 4},
        ]});
        assert_eq!(
            edicion_ausencia(&varias).unwrap().suplencias,
            vec![(11, 4), (12, 4)]
        );
    }

    #[test]
    fn suplencias_mal_formadas() {
        for mala in [
            json!({}),
            json!([1, 2]),
            json!([{"serie_id": 11}]),
            json!([{"serie_id": 11, "suplente_id": 0}]),
            json!([{"serie_id": "11", "suplente_id": 4}]),
            json!([{"serie_id": 11, "suplente_id": 4, "desde": "2026-12-28"}]),
        ] {
            let cuerpo = json!({"version": 0, "suplencias": mala});
            assert_eq!(campo(edicion_ausencia(&cuerpo)), "suplencias", "{mala}");
        }
    }

    #[test]
    fn edicion_conserva_lo_que_no_viene() {
        let cuerpo = json!({"version": 3, "suplencias": []});
        assert_eq!(
            edicion_ausencia(&cuerpo),
            Ok(EdicionAusencia {
                version: 3,
                desde: None,
                hasta: None,
                nota: None,
                suplencias: vec![],
                aprobar: false,
            })
        );
        let borra = json!({"version": 3, "suplencias": [], "nota": null, "aprobar": true,
            "hasta": "2027-01-02"});
        let edicion = edicion_ausencia(&borra).unwrap();
        assert_eq!(edicion.nota, Some(None));
        assert!(edicion.aprobar);
        assert_eq!(edicion.hasta, Some(dia(2027, 1, 2)));
        let mal = json!({"version": 3, "suplencias": [], "aprobar": "sí"});
        assert_eq!(campo(edicion_ausencia(&mal)), "aprobar");
    }
}
