//! Lista de festivos: validación de la entrada de sus rutas y lo que se propone agregar (puro,
//! probado en nativo).

use crate::actividades::alcance::rango_con_tope;
use crate::actividades::cuerpo::fecha_estricta;
use crate::entrada::{objeto, sin_control, solo_campos, texto_requerido, validacion};
use crate::error::{ErrorApi, Resultado};
use crate::recurrencia::{Festivo, Festivos, MotivoNoQuitar, obligatorios};
use chrono::{Datelike, Months, NaiveDate};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;

/// Longitud máxima del nombre de un festivo, en caracteres.
pub const NOMBRE_MAXIMO: usize = 80;
/// Festivos que se pueden agregar de una vez.
pub const LISTA_MAXIMA: usize = 50;
/// Días como máximo (contando ambos extremos) de `GET /api/festivos`.
const DIAS_MAXIMOS_CONSULTA: i64 = 800;
/// Hasta cuántos meses después de hoy se admite un festivo.
const MESES_MAXIMOS: u32 = 24;

const MENSAJE_LISTA: &str = "Agrega de 1 a 50 festivos";
const MENSAJE_FECHA: &str = "La fecha debe ser AAAA-MM-DD";

/// Un festivo como lo ven las respuestas, el calendario y el alta.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FestivoVisto {
    pub fecha: NaiveDate,
    pub nombre: String,
}

impl From<&Festivo> for FestivoVisto {
    fn from(festivo: &Festivo) -> Self {
        FestivoVisto {
            fecha: festivo.fecha,
            nombre: festivo.nombre.clone(),
        }
    }
}

/// `?desde&hasta` de `GET /api/festivos`: hasta 800 días.
pub fn rango_de_consulta(
    desde: Option<&str>,
    hasta: Option<&str>,
) -> Resultado<(NaiveDate, NaiveDate)> {
    rango_con_tope(desde, hasta, DIAS_MAXIMOS_CONSULTA)
}

/// Nombre recortado, de 1 a 80 caracteres y sin caracteres de control.
fn nombre_valido(valor: &str) -> Resultado<String> {
    let nombre = valor.trim();
    let mensaje = if nombre.is_empty() {
        "El nombre es obligatorio"
    } else if !sin_control(nombre) {
        "El nombre no puede tener saltos de línea ni caracteres de control"
    } else if nombre.chars().count() > NOMBRE_MAXIMO {
        "El nombre no puede tener más de 80 caracteres"
    } else {
        return Ok(nombre.to_string());
    };
    Err(validacion(mensaje, "nombre"))
}

/// `{festivos: [{fecha, nombre}]}` del alta, de 1 a 50, visto `hoy` con los `existentes`. Cada
/// fecha va de `hoy` a dos años después y no está ya en la base ni antes en la misma lista.
pub fn alta(cuerpo: &Value, hoy: NaiveDate, existentes: &Festivos) -> Resultado<Vec<FestivoVisto>> {
    let campos = objeto(cuerpo)?;
    solo_campos(campos, &["festivos"])?;
    let lista = campos
        .get("festivos")
        .and_then(Value::as_array)
        .filter(|lista| (1..=LISTA_MAXIMA).contains(&lista.len()))
        .ok_or_else(|| validacion(MENSAJE_LISTA, "festivos"))?;
    let limite = hoy
        .checked_add_months(Months::new(MESES_MAXIMOS))
        .unwrap_or(NaiveDate::MAX);
    let mut vistas = HashSet::new();
    lista
        .iter()
        .map(|elemento| {
            let datos = elemento
                .as_object()
                .ok_or_else(|| validacion(MENSAJE_LISTA, "festivos"))?;
            solo_campos(datos, &["fecha", "nombre"])?;
            let fecha = fecha_estricta(texto_requerido(elemento, "fecha")?)
                .ok_or_else(|| validacion(MENSAJE_FECHA, "fecha"))?;
            let nombre = nombre_valido(texto_requerido(elemento, "nombre")?)?;
            let rechazo = if fecha < hoy {
                Some(format!("No se puede agregar un festivo pasado ({fecha})"))
            } else if fecha > limite {
                Some(format!("El festivo {fecha} está a más de dos años"))
            } else if existentes.en(fecha).is_some() || !vistas.insert(fecha) {
                Some(ya_es_festivo(fecha))
            } else {
                None
            };
            match rechazo {
                Some(mensaje) => Err(validacion(&mensaje, "fecha")),
                None => Ok(FestivoVisto { fecha, nombre }),
            }
        })
        .collect()
}

/// Mensaje del 422 de una fecha repetida (también el de una carrera entre dos altas).
pub fn ya_es_festivo(fecha: NaiveDate) -> String {
    format!("El {fecha} ya es festivo")
}

/// `{nombre}` de `PATCH`: la fecha no se edita.
pub fn nombre_pedido(cuerpo: &Value) -> Resultado<String> {
    solo_campos(objeto(cuerpo)?, &["nombre"])?;
    nombre_valido(texto_requerido(cuerpo, "nombre")?)
}

/// Los descansos obligatorios de este año y el siguiente, de `hoy` en adelante, que falten.
pub fn propuestos(festivos: &Festivos, hoy: NaiveDate) -> Vec<FestivoVisto> {
    [hoy.year(), hoy.year() + 1]
        .into_iter()
        .flat_map(obligatorios)
        .filter(|(fecha, _)| *fecha >= hoy && festivos.en(*fecha).is_none())
        .map(|(fecha, nombre)| FestivoVisto {
            fecha,
            nombre: nombre.to_string(),
        })
        .collect()
}

/// El 422 de un festivo que ya no se puede quitar.
pub fn error_al_quitar(motivo: MotivoNoQuitar) -> ErrorApi {
    let mensaje = match motivo {
        MotivoNoQuitar::NoEsFuturo => "Solo se puede quitar un festivo posterior a hoy",
        MotivoNoQuitar::YaSeAdelanto => {
            "Ya pasó el día al que se adelantaron las actividades de este festivo"
        }
    };
    validacion(mensaje, "fecha")
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::error::ErrorApi;
    use crate::recurrencia::util_pruebas::{f, festivos};
    use serde_json::{Value, json};

    /// (mensaje, campo) del 422.
    fn error_de<T: std::fmt::Debug>(r: Resultado<T>) -> (String, Option<String>) {
        match r {
            Err(ErrorApi::Validacion { mensaje, campo }) => (mensaje, campo),
            otro => panic!("se esperaba validación: {otro:?}"),
        }
    }

    fn con_campo(mensaje: &str, campo: &str) -> (String, Option<String>) {
        (mensaje.to_string(), Some(campo.to_string()))
    }

    fn lista(fechas: &[&str]) -> Value {
        let festivos: Vec<Value> = fechas
            .iter()
            .map(|d| json!({ "fecha": d, "nombre": "Puente" }))
            .collect();
        json!({ "festivos": festivos })
    }

    /// El alta de esas fechas vista `hoy`, sin festivos guardados.
    fn pedir(fechas: &[&str], hoy: &str) -> Resultado<Vec<FestivoVisto>> {
        alta(&lista(fechas), f(hoy), &Festivos::default())
    }

    #[test]
    fn alta_valida_recorta_el_nombre_y_admite_hoy() {
        let cuerpo = json!({ "festivos": [
            { "fecha": "2026-12-27", "nombre": "  Hoy  " },
            { "fecha": "2027-01-04", "nombre": "ñ".repeat(80) },
        ] });
        assert_eq!(
            alta(&cuerpo, f("2026-12-27"), &Festivos::default()).unwrap(),
            vec![
                FestivoVisto {
                    fecha: f("2026-12-27"),
                    nombre: "Hoy".to_string()
                },
                FestivoVisto {
                    fecha: f("2027-01-04"),
                    nombre: "ñ".repeat(80)
                },
            ]
        );
    }

    #[test]
    fn alta_repetida_en_la_lista_o_en_la_base() {
        let repetida = con_campo("El 2027-01-04 ya es festivo", "fecha");
        let dos = pedir(&["2027-01-04", "2027-01-04"], "2026-12-27");
        assert_eq!(error_de(dos), repetida);
        let guardada = alta(
            &lista(&["2027-01-05", "2027-01-04"]),
            f("2026-12-27"),
            &festivos(&["2027-01-04"]),
        );
        assert_eq!(error_de(guardada), repetida);
    }

    #[test]
    fn alta_pasada_o_demasiado_lejana() {
        assert_eq!(
            error_de(pedir(&["2026-12-26"], "2026-12-27")),
            con_campo(
                "No se puede agregar un festivo pasado (2026-12-26)",
                "fecha"
            )
        );
        for (hoy, limite, pasado) in [
            ("2026-12-27", "2028-12-27", "2028-12-28"),
            // Desde un 29 de febrero, hasta el último día de febrero.
            ("2028-02-29", "2030-02-28", "2030-03-01"),
            ("2027-12-31", "2029-12-31", "2030-01-01"),
        ] {
            assert!(pedir(&[limite], hoy).is_ok(), "{hoy}");
            assert_eq!(
                error_de(pedir(&[pasado], hoy)),
                con_campo(
                    &format!("El festivo {pasado} está a más de dos años"),
                    "fecha"
                )
            );
        }
    }

    #[test]
    fn alta_de_1_a_50() {
        let dias: Vec<String> = f("2027-01-01")
            .iter_days()
            .take(51)
            .map(|d| d.to_string())
            .collect();
        let dias: Vec<&str> = dias.iter().map(String::as_str).collect();
        assert!(pedir(&dias[..1], "2026-12-27").is_ok());
        assert_eq!(pedir(&dias[..50], "2026-12-27").unwrap().len(), 50);
        for fechas in [&dias[..0], &dias[..]] {
            assert_eq!(
                error_de(pedir(fechas, "2026-12-27")),
                con_campo("Agrega de 1 a 50 festivos", "festivos")
            );
        }
    }

    #[test]
    fn alta_con_datos_mal_formados() {
        let hoy = f("2026-12-27");
        let campo = |cuerpo: Value| error_de(alta(&cuerpo, hoy, &Festivos::default())).1;
        let con = |fecha: Value, nombre: Value| json!({ "festivos": [{ "fecha": fecha, "nombre": nombre }] });
        for cuerpo in [
            json!({}),
            json!({ "festivos": null }),
            json!({ "festivos": "2027-01-04" }),
            json!({ "festivos": ["2027-01-04"] }),
        ] {
            assert_eq!(campo(cuerpo.clone()), Some("festivos".into()), "{cuerpo}");
        }
        for fecha in [
            json!(null),
            json!(1),
            json!("2027-02-30"),
            json!("2027-1-4"),
        ] {
            assert_eq!(campo(con(fecha, json!("A"))), Some("fecha".into()));
        }
        for nombre in [
            json!(null),
            json!(3),
            json!(""),
            json!("   "),
            json!("a\nb"),
            json!("a".repeat(81)),
        ] {
            assert_eq!(
                campo(con(json!("2027-01-04"), nombre.clone())),
                Some("nombre".into()),
                "{nombre}"
            );
        }
        let con_extra = json!({ "festivos": [
            { "fecha": "2027-01-04", "nombre": "A", "agregado_el": "2020-01-01" }
        ] });
        assert_eq!(campo(con_extra), Some("agregado_el".into()));
        assert_eq!(
            campo(json!({ "festivos": [], "otro": 1 })),
            Some("otro".into())
        );
    }

    #[test]
    fn nombre_al_renombrar() {
        assert_eq!(
            nombre_pedido(&json!({ "nombre": " Puente " })).unwrap(),
            "Puente"
        );
        for cuerpo in [
            json!({}),
            json!({ "nombre": "" }),
            json!({ "nombre": "a".repeat(81) }),
        ] {
            assert_eq!(error_de(nombre_pedido(&cuerpo)).1, Some("nombre".into()));
        }
        // La fecha no se edita.
        let con_fecha = json!({ "nombre": "A", "fecha": "2027-01-04" });
        assert_eq!(error_de(nombre_pedido(&con_fecha)).1, Some("fecha".into()));
    }

    #[test]
    fn propuestos_de_dos_anios_de_hoy_en_adelante_que_falten() {
        let fechas = |guardados: &[&str], hoy: &str| -> Vec<String> {
            propuestos(&festivos(guardados), f(hoy))
                .iter()
                .map(|p| p.fecha.to_string())
                .collect()
        };
        let de_2028 = [
            "2028-01-01",
            "2028-02-07",
            "2028-03-20",
            "2028-05-01",
            "2028-09-16",
            "2028-11-20",
            "2028-12-25",
        ];
        // El 31 de diciembre ya solo queda el año siguiente.
        assert_eq!(fechas(&[], "2027-12-31"), de_2028);
        // El de hoy se propone; el que ya está, no.
        let desde_navidad = fechas(&["2028-01-01"], "2027-12-25");
        assert_eq!(desde_navidad[0], "2027-12-25");
        assert_eq!(desde_navidad[1..], de_2028[1..]);
        assert_eq!(
            propuestos(&Festivos::default(), f("2027-12-25"))[0].nombre,
            "Navidad"
        );
    }

    #[test]
    fn motivos_de_no_quitar() {
        assert_eq!(
            error_de::<()>(Err(error_al_quitar(MotivoNoQuitar::NoEsFuturo))),
            con_campo("Solo se puede quitar un festivo posterior a hoy", "fecha")
        );
        assert_eq!(
            error_de::<()>(Err(error_al_quitar(MotivoNoQuitar::YaSeAdelanto))),
            con_campo(
                "Ya pasó el día al que se adelantaron las actividades de este festivo",
                "fecha"
            )
        );
    }
}
