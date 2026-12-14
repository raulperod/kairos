//! Filtros de la búsqueda y las estadísticas de seguimiento.

use super::alcance::{id_positivo, rango_con_tope};
use crate::entrada::validacion;
use crate::error::Resultado;
use chrono::NaiveDate;

/// Días como máximo (contando ambos extremos) que abarca un periodo de seguimiento.
pub const DIAS_MAXIMOS_SEGUIMIENTO: i64 = 366;
/// Caracteres como máximo del texto de búsqueda.
pub const TEXTO_BUSQUEDA_MAXIMO: usize = 100;

/// Filtro por categoría: una concreta o las actividades sin categoría.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FiltroCategoria {
    Una(i64),
    Ninguna,
}

/// Filtro por el estado de la ocurrencia.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FiltroEstado {
    Pendiente,
    Atrasada,
    SinResolver,
    Completada,
    ATiempo,
    Tarde,
    Pospuesta,
    Omitida,
}

/// Filtros ya validados de una consulta de seguimiento.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Filtros {
    pub desde: NaiveDate,
    pub hasta: NaiveDate,
    /// Ya normalizado (ver `normalizar`); `None` si vino vacío.
    pub texto: Option<String>,
    pub categoria: Option<FiltroCategoria>,
    pub estado: Option<FiltroEstado>,
}

impl Filtros {
    /// Solo un periodo, sin texto, categoría ni estado.
    pub fn rango(desde: NaiveDate, hasta: NaiveDate) -> Filtros {
        Filtros {
            desde,
            hasta,
            texto: None,
            categoria: None,
            estado: None,
        }
    }
}

/// Minúsculas y sin acentos ni diéresis (á→a, é→e, í→i, ó→o, ú→u, ü→u, ñ→n);
/// los espacios repetidos se juntan y se recortan los extremos.
pub fn normalizar(texto: &str) -> String {
    let simple: String = texto
        .chars()
        .flat_map(char::to_lowercase)
        .map(|c| match c {
            'á' => 'a',
            'é' => 'e',
            'í' => 'i',
            'ó' => 'o',
            'ú' | 'ü' => 'u',
            'ñ' => 'n',
            otro => otro,
        })
        .collect();
    simple.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Parámetros `desde`, `hasta`, `texto`, `categoria` (`"ninguna"` o id) y `estado`
/// (`pendiente|atrasada|sin_resolver|completada|a_tiempo|tarde|pospuesta|omitida`).
pub fn filtros(
    desde: Option<&str>,
    hasta: Option<&str>,
    texto: Option<&str>,
    categoria: Option<&str>,
    estado: Option<&str>,
) -> Resultado<Filtros> {
    let (desde, hasta) = rango_con_tope(desde, hasta, DIAS_MAXIMOS_SEGUIMIENTO)?;
    let texto = texto.map(str::trim).filter(|t| !t.is_empty());
    if texto.is_some_and(|t| t.chars().count() > TEXTO_BUSQUEDA_MAXIMO) {
        return Err(validacion(
            &format!("El texto no puede pasar de {TEXTO_BUSQUEDA_MAXIMO} caracteres"),
            "texto",
        ));
    }
    let categoria = match categoria {
        None | Some("") => None,
        Some("ninguna") => Some(FiltroCategoria::Ninguna),
        Some(id) => Some(FiltroCategoria::Una(id_positivo(id, "categoria")?)),
    };
    let estado = match estado {
        None | Some("") => None,
        Some("pendiente") => Some(FiltroEstado::Pendiente),
        Some("atrasada") => Some(FiltroEstado::Atrasada),
        Some("sin_resolver") => Some(FiltroEstado::SinResolver),
        Some("completada") => Some(FiltroEstado::Completada),
        Some("a_tiempo") => Some(FiltroEstado::ATiempo),
        Some("tarde") => Some(FiltroEstado::Tarde),
        Some("pospuesta") => Some(FiltroEstado::Pospuesta),
        Some("omitida") => Some(FiltroEstado::Omitida),
        Some(_) => return Err(validacion("El estado no es válido", "estado")),
    };
    Ok(Filtros {
        desde,
        hasta,
        texto: texto.map(normalizar),
        categoria,
        estado,
    })
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::error::ErrorApi;

    fn campo_de<T: std::fmt::Debug>(r: Resultado<T>) -> Option<String> {
        match r {
            Err(ErrorApi::Validacion { campo, .. }) => campo,
            otro => panic!("se esperaba validación: {otro:?}"),
        }
    }

    fn con_texto(texto: Option<&str>) -> Resultado<Filtros> {
        filtros(Some("2026-11-01"), Some("2026-11-30"), texto, None, None)
    }

    #[test]
    fn rango_es_solo_el_periodo() {
        let desde = NaiveDate::from_ymd_opt(2026, 11, 2).expect("fecha válida");
        let hasta = NaiveDate::from_ymd_opt(2026, 11, 8).expect("fecha válida");
        assert_eq!(
            Filtros::rango(desde, hasta),
            filtros(Some("2026-11-02"), Some("2026-11-08"), None, None, None).unwrap()
        );
    }

    #[test]
    fn texto_vacio_o_espacios_es_none() {
        for texto in [None, Some(""), Some("   ")] {
            assert_eq!(con_texto(texto).unwrap().texto, None, "{texto:?}");
        }
    }

    #[test]
    fn texto_de_101_caracteres_es_422_en_texto() {
        assert!(con_texto(Some(&"a".repeat(100))).is_ok());
        // Se cuentan caracteres, no bytes: 100 «ñ» pasan.
        assert!(con_texto(Some(&"ñ".repeat(100))).is_ok());
        assert_eq!(
            campo_de(con_texto(Some(&"a".repeat(101)))),
            Some("texto".to_string())
        );
    }

    #[test]
    fn normaliza_mayusculas_y_acentos() {
        assert_eq!(normalizar("  Revisión  DE   Ñandú "), "revision de nandu");
        assert_eq!(normalizar("PINGÜINO ÁÉÍÓÚ"), "pinguino aeiou");
    }

    #[test]
    fn normalizar_conserva_simbolos() {
        assert_eq!(normalizar("50%_a'b"), "50%_a'b");
    }

    #[test]
    fn el_texto_de_los_filtros_sale_normalizado() {
        assert_eq!(
            con_texto(Some("  Revisión  DE ")).unwrap().texto,
            Some("revision de".to_string())
        );
    }

    #[test]
    fn categoria_ninguna_y_numero() {
        let con = |c| filtros(Some("2026-11-01"), Some("2026-11-30"), None, c, None).unwrap();
        assert_eq!(
            con(Some("ninguna")).categoria,
            Some(FiltroCategoria::Ninguna)
        );
        assert_eq!(con(Some("7")).categoria, Some(FiltroCategoria::Una(7)));
        assert_eq!(con(Some("")).categoria, None);
        assert_eq!(con(None).categoria, None);
    }

    #[test]
    fn categoria_cero_o_texto_es_422() {
        for texto in ["0", "-1", "abc", "Ninguna"] {
            let r = filtros(
                Some("2026-11-01"),
                Some("2026-11-30"),
                None,
                Some(texto),
                None,
            );
            assert_eq!(campo_de(r), Some("categoria".to_string()), "{texto:?}");
        }
    }

    #[test]
    fn estados_conocidos_se_interpretan() {
        let con = |e| filtros(Some("2026-11-01"), Some("2026-11-30"), None, None, e).unwrap();
        assert_eq!(con(Some("pendiente")).estado, Some(FiltroEstado::Pendiente));
        assert_eq!(con(Some("atrasada")).estado, Some(FiltroEstado::Atrasada));
        assert_eq!(
            con(Some("sin_resolver")).estado,
            Some(FiltroEstado::SinResolver)
        );
        assert_eq!(
            con(Some("completada")).estado,
            Some(FiltroEstado::Completada)
        );
        assert_eq!(con(Some("a_tiempo")).estado, Some(FiltroEstado::ATiempo));
        assert_eq!(con(Some("tarde")).estado, Some(FiltroEstado::Tarde));
        assert_eq!(con(Some("pospuesta")).estado, Some(FiltroEstado::Pospuesta));
        assert_eq!(con(Some("omitida")).estado, Some(FiltroEstado::Omitida));
        assert_eq!(con(Some("")).estado, None);
        assert_eq!(con(None).estado, None);
    }

    #[test]
    fn estado_desconocido_es_422_en_estado() {
        let r = filtros(
            Some("2026-11-01"),
            Some("2026-11-30"),
            None,
            None,
            Some("hecha"),
        );
        assert_eq!(campo_de(r), Some("estado".to_string()));
    }

    #[test]
    fn el_periodo_llega_hasta_366_dias() {
        assert!(filtros(Some("2026-01-01"), Some("2027-01-01"), None, None, None).is_ok());
        let r = filtros(Some("2026-01-01"), Some("2027-01-02"), None, None, None);
        assert_eq!(campo_de(r), Some("hasta".to_string()));
    }
}
