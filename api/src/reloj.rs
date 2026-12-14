//! Reloj: "hoy" en la zona horaria configurada e instantes UTC en texto.

use crate::error::ErrorApi;
use chrono::{DateTime, Datelike, NaiveDate, NaiveDateTime, TimeZone, Timelike, Utc};
use chrono_tz::Tz;

/// Formato de los instantes guardados en D1 y en JSON.
pub(crate) const FORMATO_INSTANTE: &str = "%Y-%m-%dT%H:%M:%SZ";

fn zona_horaria(zona: &str) -> Result<Tz, ErrorApi> {
    zona.parse::<Tz>()
        .map_err(|_| ErrorApi::Interno(format!("zona horaria desconocida: {zona}")))
}

fn desde_ms(ahora_ms: i64) -> Result<DateTime<Utc>, ErrorApi> {
    DateTime::from_timestamp_millis(ahora_ms)
        .ok_or_else(|| ErrorApi::Interno(format!("instante fuera de rango: {ahora_ms}")))
}

/// Fecha local de "hoy" en `zona` para el instante `ahora_ms` (milisegundos Unix).
pub fn hoy_en_zona(ahora_ms: i64, zona: &str) -> Result<NaiveDate, ErrorApi> {
    let tz = zona_horaria(zona)?;
    Ok(desde_ms(ahora_ms)?.with_timezone(&tz).date_naive())
}

/// El instante `YYYY-MM-DDTHH:MM:SSZ` en la hora de `zona`.
fn en_zona(instante_iso: &str, zona: &str) -> Result<DateTime<Tz>, ErrorApi> {
    let tz = zona_horaria(zona)?;
    let utc = NaiveDateTime::parse_from_str(instante_iso, FORMATO_INSTANTE)
        .map_err(|_| ErrorApi::Interno(format!("instante mal formado: {instante_iso}")))?
        .and_utc();
    Ok(utc.with_timezone(&tz))
}

/// Fecha y hora local en `zona` del instante `ahora_ms` (milisegundos Unix).
pub fn fecha_hora_en_zona(ahora_ms: i64, zona: &str) -> Result<NaiveDateTime, ErrorApi> {
    let tz = zona_horaria(zona)?;
    Ok(desde_ms(ahora_ms)?.with_timezone(&tz).naive_local())
}

/// Fecha local en `zona` del instante `YYYY-MM-DDTHH:MM:SSZ`.
pub fn fecha_local(instante_iso: &str, zona: &str) -> Result<NaiveDate, ErrorApi> {
    Ok(en_zona(instante_iso, zona)?.date_naive())
}

/// Hora local `HH:MM` en `zona` del instante `YYYY-MM-DDTHH:MM:SSZ`.
pub fn hora_local(instante_iso: &str, zona: &str) -> Result<String, ErrorApi> {
    let local = en_zona(instante_iso, zona)?;
    Ok(format!("{:02}:{:02}", local.hour(), local.minute()))
}

/// Medianoche local de `fecha` en `zona`, como instante UTC `YYYY-MM-DDTHH:MM:SSZ`.
pub fn inicio_del_dia_utc(fecha: NaiveDate, zona: &str) -> Result<String, ErrorApi> {
    let tz = zona_horaria(zona)?;
    let medianoche = fecha.and_time(chrono::NaiveTime::MIN);
    // Si esa medianoche es ambigua (cambio de hora) se toma la primera; si no existe, es error.
    let local = tz
        .from_local_datetime(&medianoche)
        .earliest()
        .ok_or_else(|| ErrorApi::Interno(format!("medianoche inexistente: {fecha} en {zona}")))?;
    Ok(instante_iso(local.timestamp_millis()))
}

/// Instante UTC como texto `YYYY-MM-DDTHH:MM:SSZ` (se descartan los milisegundos).
pub fn instante_iso(ahora_ms: i64) -> String {
    // Fuera del rango de chrono (±262 000 años) no hay instante representable;
    // se usa la época Unix para no entrar en pánico.
    let t = DateTime::from_timestamp_millis(ahora_ms).unwrap_or(DateTime::UNIX_EPOCH);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        t.year(),
        t.month(),
        t.day(),
        t.hour(),
        t.minute(),
        t.second()
    )
}

/// Milisegundos Unix del instante `YYYY-MM-DDTHH:MM:SSZ`; `None` si está mal formado.
pub fn ms_desde_iso(instante_iso: &str) -> Option<i64> {
    NaiveDateTime::parse_from_str(instante_iso, FORMATO_INSTANTE)
        .ok()
        .map(|t| t.and_utc().timestamp_millis())
}

#[cfg(test)]
mod pruebas {
    use super::*;

    fn f(texto: &str) -> NaiveDate {
        NaiveDate::parse_from_str(texto, "%Y-%m-%d").expect("fecha de prueba inválida")
    }

    fn es_interno<T: std::fmt::Debug>(resultado: Result<T, ErrorApi>) -> bool {
        matches!(resultado, Err(ErrorApi::Interno(_)))
    }

    #[test]
    fn medianoche_utc_no_cambia_el_dia_local() {
        // 2026-11-11T02:00:00Z
        assert_eq!(
            hoy_en_zona(1_794_362_400_000, "America/Hermosillo").unwrap(),
            f("2026-11-10")
        );
    }

    #[test]
    fn zona_desconocida_es_error_interno() {
        assert!(es_interno(hoy_en_zona(1_794_362_400_000, "Marte/Olimpo")));
        assert!(es_interno(fecha_local(
            "2026-11-11T02:00:00Z",
            "Marte/Olimpo"
        )));
    }

    #[test]
    fn fecha_y_hora_local_de_un_instante() {
        // 2026-11-18T06:55:00Z es el 17 a las 23:55 en UTC−7.
        let ms = 1_794_984_900_000;
        assert_eq!(
            fecha_hora_en_zona(ms, "America/Hermosillo").unwrap(),
            f("2026-11-17").and_hms_opt(23, 55, 0).unwrap()
        );
        assert!(es_interno(fecha_hora_en_zona(ms, "Marte/Olimpo")));
    }

    #[test]
    fn hora_local_de_instante_utc() {
        assert_eq!(
            hora_local("2026-11-11T02:00:00Z", "America/Hermosillo").unwrap(),
            "19:00"
        );
        assert_eq!(
            hora_local("2026-11-10T15:41:59Z", "America/Hermosillo").unwrap(),
            "08:41"
        );
        assert_eq!(hora_local("2026-11-10T00:05:00Z", "UTC").unwrap(), "00:05");
    }

    #[test]
    fn hora_local_con_datos_invalidos_es_error_interno() {
        assert!(es_interno(hora_local(
            "2026-11-11T02:00:00Z",
            "Marte/Olimpo"
        )));
        assert!(es_interno(hora_local(
            "2026-11-11 02:00",
            "America/Hermosillo"
        )));
    }

    #[test]
    fn inicio_del_dia_en_hermosillo() {
        assert_eq!(
            inicio_del_dia_utc(f("2026-11-10"), "America/Hermosillo").unwrap(),
            "2026-11-10T07:00:00Z"
        );
        assert_eq!(
            inicio_del_dia_utc(f("2026-11-10"), "UTC").unwrap(),
            "2026-11-10T00:00:00Z"
        );
    }

    #[test]
    fn inicio_del_dia_con_zona_desconocida_es_error_interno() {
        assert!(es_interno(inicio_del_dia_utc(
            f("2026-11-10"),
            "Marte/Olimpo"
        )));
    }

    #[test]
    fn instante_formato() {
        assert_eq!(instante_iso(1_794_362_400_000), "2026-11-11T02:00:00Z");
    }

    #[test]
    fn instante_trunca_milisegundos() {
        assert_eq!(instante_iso(1_794_362_400_999), "2026-11-11T02:00:00Z");
    }

    #[test]
    fn fecha_local_de_instante_utc() {
        assert_eq!(
            fecha_local("2026-11-11T02:00:00Z", "America/Hermosillo").unwrap(),
            f("2026-11-10")
        );
    }

    #[test]
    fn fecha_local_instante_mal_formado_es_error_interno() {
        assert!(es_interno(fecha_local(
            "2026-11-11 02:00",
            "America/Hermosillo"
        )));
        assert!(es_interno(fecha_local(
            "2026-11-11T02:00:00",
            "America/Hermosillo"
        )));
    }

    #[test]
    fn ms_desde_iso_es_inverso_de_instante_iso() {
        assert_eq!(
            ms_desde_iso("2026-11-11T02:00:00Z"),
            Some(1_794_362_400_000)
        );
        assert_eq!(
            ms_desde_iso(&instante_iso(1_794_362_400_999)),
            Some(1_794_362_400_000)
        );
        assert_eq!(ms_desde_iso("1970-01-01T00:00:00Z"), Some(0));
    }

    #[test]
    fn ms_desde_iso_mal_formado_es_none() {
        for texto in [
            "",
            "2026-11-11",
            "2026-11-11 02:00:00Z",
            "2026-11-11T02:00:00",
            "2026-11-11T02:00:00.000Z",
            "2026-13-11T02:00:00Z",
            "2026-11-11T02:00:00Z ",
        ] {
            assert_eq!(ms_desde_iso(texto), None, "{texto:?}");
        }
    }
}
