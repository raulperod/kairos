//! Corte de una serie: termina la vigente el día anterior a un cambio.

use super::regla::ErrorRegla;
use super::serie::Serie;
use chrono::{Days, NaiveDate};

/// Copia de `serie` terminada el día anterior a `desde`. `RangoInvalido` si `desde <= fecha_inicio`
/// o si `desde` es posterior a `fecha_fin`.
pub fn cortar(serie: &Serie, desde: NaiveDate) -> Result<Serie, ErrorRegla> {
    if desde <= serie.fecha_inicio || serie.fecha_fin.is_some_and(|fin| desde > fin) {
        return Err(ErrorRegla::RangoInvalido);
    }
    // `desde > fecha_inicio`, así que el día anterior existe; el error es solo defensivo.
    let fin = desde
        .checked_sub_days(Days::new(1))
        .ok_or(ErrorRegla::RangoInvalido)?;
    // `clone` copia la serie completa (regla, pausas, ...) para no tocar la original.
    let mut copia = serie.clone();
    copia.fecha_fin = Some(fin);
    Ok(copia)
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::recurrencia::generar::fechas;
    use crate::recurrencia::regla::{ErrorRegla, Regla};
    use crate::recurrencia::util_pruebas::{f, serie};

    #[test]
    fn cortar_no_duplica_ni_pierde() {
        let vieja = serie(Regla::Diaria { intervalo: 1 }, "2026-11-01");
        let anterior = cortar(&vieja, f("2026-11-10")).unwrap();
        assert_eq!(anterior.fecha_fin, Some(f("2026-11-09")));
        let nueva = serie(Regla::Diaria { intervalo: 1 }, "2026-11-10");
        let mut todas = fechas(&anterior, f("2026-11-01"), f("2026-11-20"));
        todas.extend(fechas(&nueva, f("2026-11-01"), f("2026-11-20")));
        assert_eq!(todas.len(), 20);
        todas.dedup();
        assert_eq!(todas.len(), 20);
    }

    #[test]
    fn cortar_en_el_inicio_es_invalido() {
        let vieja = serie(Regla::Diaria { intervalo: 1 }, "2026-11-01");
        assert_eq!(
            cortar(&vieja, f("2026-11-01")).err(),
            Some(ErrorRegla::RangoInvalido)
        );
        assert_eq!(
            cortar(&vieja, f("2026-10-01")).err(),
            Some(ErrorRegla::RangoInvalido)
        );
    }

    #[test]
    fn cortar_despues_del_fin_es_invalido() {
        let mut vieja = serie(Regla::Diaria { intervalo: 1 }, "2026-11-01");
        vieja.fecha_fin = Some(f("2026-11-20"));
        assert_eq!(
            cortar(&vieja, f("2026-11-21")).err(),
            Some(ErrorRegla::RangoInvalido)
        );
        let ok = cortar(&vieja, f("2026-11-20")).unwrap();
        assert_eq!(ok.fecha_fin, Some(f("2026-11-19")));
        assert_eq!(ok.fecha_inicio, vieja.fecha_inicio);
        assert_eq!(ok.regla, vieja.regla);
        assert_eq!(ok.arrastrar, vieja.arrastrar);
    }
}
