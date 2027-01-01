//! Calendario de avisos: cuándo toca enviar cada tipo de aviso.

use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime, Weekday};

use crate::avisos::preferencias::{HORA_SEMANAL, MINUTOS_PREVIO, Preferencias};
use crate::reloj::instante_iso;

/// Horas de recuperación del resumen y del semanal tras su hora.
pub const VENTANA_HORAS: i64 = 4;

/// Tipos de aviso que el sistema puede enviar: los de correo y, con `Push`, los mismos como
/// notificación (cada canal se reclama por separado en `avisos_enviados`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TipoAviso {
    Resumen,
    Previo,
    Asignacion,
    Semanal,
    Prueba,
    ResumenPush,
    PrevioPush,
    AsignacionPush,
    SemanalPush,
    PruebaPush,
}

/// Los avisos de correo que cuentan para `AVISOS_TOPE_DIARIO` (ni la prueba ni las
/// notificaciones, que no pasan por Resend).
pub const TIPOS_DEL_TOPE: [TipoAviso; 4] = [
    TipoAviso::Resumen,
    TipoAviso::Previo,
    TipoAviso::Asignacion,
    TipoAviso::Semanal,
];

/// Lo que una actividad o una solicitud de cualquier cuenta puede disparar: previos y
/// asignaciones. Los resúmenes y semanales son a lo más uno por persona.
pub const TIPOS_A_PEDIDO: [TipoAviso; 2] = [TipoAviso::Previo, TipoAviso::Asignacion];

/// Correos del día UTC, para repartir `AVISOS_TOPE_DIARIO`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Consumo {
    /// Todos los [`TIPOS_DEL_TOPE`].
    pub total: u32,
    /// Los [`TIPOS_A_PEDIDO`].
    pub a_pedido: u32,
    /// Cuántos avisos distintos de [`TIPOS_A_PEDIDO`] causó la misma cuenta, sin contar el que se va
    /// a enviar: una asignación a un equipo es uno, aunque salga un correo por persona.
    pub de_la_cuenta: u32,
}

/// Si un correo cabe en el reparto del tope diario.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Cupo {
    Hay,
    /// Este no sale, pero los de otros tipos o de otras cuentas pueden salir.
    SinParte,
    /// Ya no sale ninguno.
    Agotado,
}

/// Reparte `tope`: un tercio queda reservado para resúmenes y semanales, y una sola cuenta causa a
/// lo más la mitad de los previos y asignaciones. Así nadie deja sin avisos a los demás.
pub fn cupo(tope: u32, tipo: TipoAviso, consumo: &Consumo) -> Cupo {
    if consumo.total >= tope {
        return Cupo::Agotado;
    }
    let parte = tope - tope / 3;
    if TIPOS_A_PEDIDO.contains(&tipo)
        && (consumo.a_pedido >= parte || consumo.de_la_cuenta >= parte.div_ceil(2))
    {
        return Cupo::SinParte;
    }
    Cupo::Hay
}

impl TipoAviso {
    /// Nombre guardado en la bitácora de avisos.
    pub fn como_texto(self) -> &'static str {
        match self {
            TipoAviso::Resumen => "resumen",
            TipoAviso::Previo => "previo",
            TipoAviso::Asignacion => "asignacion",
            TipoAviso::Semanal => "semanal",
            TipoAviso::Prueba => "prueba",
            TipoAviso::ResumenPush => "resumen_push",
            TipoAviso::PrevioPush => "previo_push",
            TipoAviso::AsignacionPush => "asignacion_push",
            TipoAviso::SemanalPush => "semanal_push",
            TipoAviso::PruebaPush => "prueba_push",
        }
    }

    /// El mismo aviso como notificación push (`{tipo}_push`).
    pub fn en_push(self) -> TipoAviso {
        match self {
            TipoAviso::Resumen | TipoAviso::ResumenPush => TipoAviso::ResumenPush,
            TipoAviso::Previo | TipoAviso::PrevioPush => TipoAviso::PrevioPush,
            TipoAviso::Asignacion | TipoAviso::AsignacionPush => TipoAviso::AsignacionPush,
            TipoAviso::Semanal | TipoAviso::SemanalPush => TipoAviso::SemanalPush,
            TipoAviso::Prueba | TipoAviso::PruebaPush => TipoAviso::PruebaPush,
        }
    }
}

/// Si `ahora` cae en `[inicio, min(inicio + VENTANA_HORAS, medianoche siguiente))`.
fn en_ventana(inicio: NaiveDateTime, ahora: NaiveDateTime) -> bool {
    let medianoche = inicio
        .date()
        .succ_opt()
        .map(|d| d.and_time(chrono::NaiveTime::MIN));
    let fin = inicio + Duration::hours(VENTANA_HORAS);
    let fin = match medianoche {
        Some(m) => fin.min(m),
        None => fin,
    };
    ahora >= inicio && ahora < fin
}

/// Clave del resumen si toca: la fecha local ("2026-11-17").
pub fn toca_resumen(p: &Preferencias, ahora: NaiveDateTime) -> Option<String> {
    let fecha = ahora.date();
    if p.resumen_activo && en_ventana(fecha.and_time(p.resumen_hora), ahora) {
        Some(clave_fecha(fecha))
    } else {
        None
    }
}

/// Clave del semanal si toca: el lunes de la semana revisada y su rango (lunes, domingo).
pub fn toca_semanal(
    p: &Preferencias,
    ahora: NaiveDateTime,
) -> Option<(String, NaiveDate, NaiveDate)> {
    let hoy = ahora.date();
    if !p.semanal_equipo_activo
        || hoy.weekday() != Weekday::Mon
        || !en_ventana(hoy.and_time(HORA_SEMANAL), ahora)
    {
        return None;
    }
    let lunes = hoy - Duration::days(7);
    let domingo = hoy - Duration::days(1);
    Some((clave_fecha(lunes), lunes, domingo))
}

/// Si toca el previo de una actividad con hora en `momento`.
pub fn toca_previo(p: &Preferencias, momento: NaiveDateTime, ahora: NaiveDateTime) -> bool {
    p.previo_activo
        && ahora >= momento - Duration::minutes(i64::from(p.previo_minutos))
        && ahora < momento
}

/// Clave del previo de una ocurrencia: la serie, la fecha de la regla y, solo si toca otro día
/// (movida o pospuesta), ese día ("12:2026-11-17" o "12:2026-11-17:2026-11-18"). Así, la que se
/// mueve después de su aviso vuelve a avisar el día nuevo.
pub fn clave_previo(serie_id: i64, original: NaiveDate, toca: NaiveDate) -> String {
    let clave = format!("{serie_id}:{}", clave_fecha(original));
    if toca == original {
        clave
    } else {
        format!("{clave}:{}", clave_fecha(toca))
    }
}

/// Compuerta del Cron Trigger: solo `AVISOS_ACTIVOS = "si"` (exacto) enciende los avisos.
pub fn avisos_activos(valor: Option<&str>) -> bool {
    valor == Some("si")
}

/// `Idempotency-Key` del envío a Resend: `kairos-{usuario_id}-{tipo}-{clave}`.
pub fn clave_idempotencia(usuario_id: i64, tipo: TipoAviso, clave: &str) -> String {
    format!("kairos-{usuario_id}-{}-{clave}", tipo.como_texto())
}

/// Si el previo más largo, contado desde `ahora`, ya llega al día siguiente: entonces hay
/// que revisar también las actividades con hora de mañana (una a las 00:10 se avisa hoy).
pub fn previo_cruza_medianoche(ahora: NaiveDateTime) -> bool {
    let mas_largo = MINUTOS_PREVIO.iter().copied().max().unwrap_or(0);
    (ahora + Duration::minutes(i64::from(mas_largo))).date() > ahora.date()
}

/// Inicio de la ventana del tope diario de Resend: medianoche UTC del instante `ahora_ms`.
/// No depende de la zona horaria: la medianoche UTC es la misma para todos.
pub fn inicio_dia_utc(ahora_ms: i64) -> String {
    const MS_POR_DIA: i64 = 86_400_000;
    instante_iso(ahora_ms.div_euclid(MS_POR_DIA) * MS_POR_DIA)
}

/// Minutos que deben pasar entre un correo de prueba y el siguiente.
pub const ESPERA_PRUEBA_MINUTOS: i64 = 10;

/// Correos de prueba al día (UTC, como la cuota de Resend) por persona y entre todas. Con los
/// `AVISOS_TOPE_DIARIO` (60) quedan por debajo de los 100 diarios del plan gratuito de Resend.
pub const PRUEBAS_POR_PERSONA: u32 = 5;
pub const PRUEBAS_ENTRE_TODAS: u32 = 20;

/// Instante (ms) en que empieza el siguiente día UTC.
pub fn siguiente_dia_utc_ms(ahora_ms: i64) -> i64 {
    const MS_POR_DIA: i64 = 86_400_000;
    (ahora_ms.div_euclid(MS_POR_DIA) + 1) * MS_POR_DIA
}

/// Instante (ms) desde el que se puede pedir otra prueba tras una enviada en `enviado_ms`:
/// 10 minutos después, redondeado hacia arriba al minuto, para que la hora que se muestra
/// ya no sea rechazada.
pub fn libre_para_prueba_ms(enviado_ms: i64) -> i64 {
    const MINUTO_MS: i64 = 60_000;
    (enviado_ms + ESPERA_PRUEBA_MINUTOS * MINUTO_MS + MINUTO_MS - 1).div_euclid(MINUTO_MS)
        * MINUTO_MS
}

fn clave_fecha(f: NaiveDate) -> String {
    format!("{:04}-{:02}-{:02}", f.year(), f.month(), f.day())
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::permisos::Rol;
    use chrono::NaiveTime;

    #[test]
    fn el_tope_se_reparte_y_una_cuenta_no_se_lo_acaba() {
        let uso = |total, a_pedido, de_la_cuenta| Consumo {
            total,
            a_pedido,
            de_la_cuenta,
        };
        for tipo in TIPOS_A_PEDIDO {
            assert_eq!(cupo(60, tipo, &uso(39, 39, 19)), Cupo::Hay);
            // Una sola cuenta: 20 de los 40.
            assert_eq!(cupo(60, tipo, &uso(20, 20, 20)), Cupo::SinParte);
            // Entre todas: los otros 20 quedan para resúmenes y semanales.
            assert_eq!(cupo(60, tipo, &uso(40, 40, 0)), Cupo::SinParte);
            assert_eq!(cupo(60, tipo, &uso(60, 0, 0)), Cupo::Agotado);
            assert_eq!(cupo(1, tipo, &uso(0, 0, 0)), Cupo::Hay);
        }
        for tipo in [TipoAviso::Resumen, TipoAviso::Semanal] {
            assert_eq!(cupo(60, tipo, &uso(59, 40, 40)), Cupo::Hay);
            assert_eq!(cupo(60, tipo, &uso(60, 40, 40)), Cupo::Agotado);
        }
        assert_eq!(cupo(0, TipoAviso::Resumen, &uso(0, 0, 0)), Cupo::Agotado);
    }

    #[test]
    fn libre_para_prueba_redondea_hacia_arriba_al_minuto() {
        let base = 1_700_000_040_000; // minuto exacto
        assert_eq!(libre_para_prueba_ms(base), base + 600_000);
        assert_eq!(libre_para_prueba_ms(base + 1), base + 660_000);
        assert_eq!(libre_para_prueba_ms(base + 30_000), base + 660_000);
        assert_eq!(libre_para_prueba_ms(base + 59_999), base + 660_000);
    }

    fn fecha_hora(y: i32, m: u32, d: u32, h: u32, mi: u32) -> NaiveDateTime {
        NaiveDate::from_ymd_opt(y, m, d)
            .and_then(|f| f.and_hms_opt(h, mi, 0))
            .expect("fecha de prueba válida")
    }

    fn prefs() -> Preferencias {
        let mut p = Preferencias::por_defecto(Rol::Jefe);
        p.previo_activo = true;
        p
    }

    #[test]
    fn resumen_a_su_hora_y_dentro_de_la_ventana() {
        let p = prefs();
        assert_eq!(
            toca_resumen(&p, fecha_hora(2026, 11, 10, 7, 30)),
            Some("2026-11-10".to_string())
        );
        assert!(toca_resumen(&p, fecha_hora(2026, 11, 10, 7, 32)).is_some());
        assert!(toca_resumen(&p, fecha_hora(2026, 11, 10, 11, 29)).is_some());
    }

    #[test]
    fn resumen_fuera_de_ventana_o_apagado() {
        let mut p = prefs();
        assert_eq!(toca_resumen(&p, fecha_hora(2026, 11, 10, 11, 30)), None);
        assert_eq!(toca_resumen(&p, fecha_hora(2026, 11, 10, 7, 25)), None);
        p.resumen_activo = false;
        assert_eq!(toca_resumen(&p, fecha_hora(2026, 11, 10, 7, 30)), None);
    }

    #[test]
    fn resumen_de_la_noche_no_cruza_medianoche() {
        let mut p = prefs();
        p.resumen_hora = NaiveTime::from_hms_opt(23, 30, 0).expect("hora válida");
        assert!(toca_resumen(&p, fecha_hora(2026, 11, 10, 23, 45)).is_some());
        assert_eq!(toca_resumen(&p, fecha_hora(2026, 11, 11, 0, 5)), None);
    }

    #[test]
    fn resumen_de_las_22_se_recorta_a_medianoche() {
        let mut p = prefs();
        p.resumen_hora = NaiveTime::from_hms_opt(22, 0, 0).expect("hora válida");
        // Sin el recorte, la ventana de 4 horas llegaría a las 02:00 del día siguiente.
        assert_eq!(
            toca_resumen(&p, fecha_hora(2026, 11, 10, 22, 0)),
            Some("2026-11-10".to_string())
        );
        assert!(toca_resumen(&p, fecha_hora(2026, 11, 10, 23, 59)).is_some());
        let casi = NaiveDate::from_ymd_opt(2026, 11, 10)
            .and_then(|f| f.and_hms_opt(23, 59, 59))
            .expect("fecha válida");
        assert_eq!(toca_resumen(&p, casi), Some("2026-11-10".to_string()));
        assert_eq!(toca_resumen(&p, fecha_hora(2026, 11, 11, 0, 1)), None);
    }

    #[test]
    fn semanal_el_lunes_revisa_la_semana_anterior() {
        let p = prefs();
        let lunes = NaiveDate::from_ymd_opt(2026, 11, 9).expect("fecha válida");
        let domingo = NaiveDate::from_ymd_opt(2026, 11, 15).expect("fecha válida");
        assert_eq!(
            toca_semanal(&p, fecha_hora(2026, 11, 16, 7, 30)),
            Some(("2026-11-09".to_string(), lunes, domingo))
        );
    }

    #[test]
    fn semanal_otro_dia_o_tarde_no_toca() {
        let p = prefs();
        assert_eq!(toca_semanal(&p, fecha_hora(2026, 11, 10, 7, 30)), None);
        assert_eq!(toca_semanal(&p, fecha_hora(2026, 11, 16, 12, 0)), None);
    }

    #[test]
    fn previo_solo_antes_de_la_hora() {
        let p = prefs();
        let momento = fecha_hora(2026, 11, 10, 10, 0);
        assert!(toca_previo(&p, momento, fecha_hora(2026, 11, 10, 9, 45)));
        assert!(toca_previo(&p, momento, fecha_hora(2026, 11, 10, 9, 59)));
        assert!(!toca_previo(&p, momento, fecha_hora(2026, 11, 10, 10, 0)));
        assert!(!toca_previo(&p, momento, fecha_hora(2026, 11, 10, 9, 40)));
    }

    #[test]
    fn previo_que_cruza_la_medianoche() {
        let p = prefs();
        let momento = fecha_hora(2026, 11, 18, 0, 10);
        assert!(toca_previo(&p, momento, fecha_hora(2026, 11, 17, 23, 55)));
        assert!(!toca_previo(&p, momento, fecha_hora(2026, 11, 17, 23, 50)));
    }

    #[test]
    fn solo_si_exacto_enciende_los_avisos() {
        assert!(avisos_activos(Some("si")));
        for valor in [
            Some("no"),
            Some(""),
            Some("SI"),
            Some(" si"),
            Some("sí"),
            None,
        ] {
            assert!(!avisos_activos(valor), "{valor:?}");
        }
    }

    #[test]
    fn clave_de_idempotencia_de_resend() {
        assert_eq!(
            clave_idempotencia(7, TipoAviso::Resumen, "2026-11-17"),
            "kairos-7-resumen-2026-11-17"
        );
        assert_eq!(
            clave_idempotencia(
                12,
                TipoAviso::Previo,
                &clave_previo(40, fecha(2026, 11, 18), fecha(2026, 11, 18))
            ),
            "kairos-12-previo-40:2026-11-18"
        );
        assert_eq!(
            clave_idempotencia(3, TipoAviso::Asignacion, "915"),
            "kairos-3-asignacion-915"
        );
    }

    #[test]
    fn el_previo_mas_largo_cruza_a_manana() {
        assert!(!previo_cruza_medianoche(fecha_hora(2026, 11, 17, 22, 59)));
        assert!(previo_cruza_medianoche(fecha_hora(2026, 11, 17, 23, 0)));
        assert!(previo_cruza_medianoche(fecha_hora(2026, 11, 17, 23, 55)));
        assert!(!previo_cruza_medianoche(fecha_hora(2026, 11, 18, 0, 5)));
    }

    fn fecha(y: i32, m: u32, d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, d).expect("fecha válida")
    }

    #[test]
    fn inicio_dia_utc_es_la_medianoche_utc_del_instante() {
        // Aunque en la zona local aún sea el día 17 (18:00 en UTC−7), cuenta el día UTC.
        let ms = NaiveDate::from_ymd_opt(2026, 11, 18)
            .and_then(|f| f.and_hms_opt(1, 0, 0))
            .expect("fecha válida")
            .and_utc()
            .timestamp_millis();
        assert_eq!(inicio_dia_utc(ms), "2026-11-18T00:00:00Z");
    }

    #[test]
    fn textos_y_clave_del_previo() {
        assert_eq!(TipoAviso::Asignacion.como_texto(), "asignacion");
        assert_eq!(TipoAviso::Prueba.como_texto(), "prueba");
        let f = NaiveDate::from_ymd_opt(2026, 11, 17).expect("fecha válida");
        assert_eq!(clave_previo(12, f, f), "12:2026-11-17");
        // Si toca otro día (movida o pospuesta), la clave lo lleva: ese día tiene su aviso.
        assert_eq!(
            clave_previo(12, f, fecha(2026, 11, 18)),
            "12:2026-11-17:2026-11-18"
        );
    }

    #[test]
    fn la_notificacion_usa_el_tipo_con_sufijo_push() {
        let pares = [
            (TipoAviso::Resumen, "resumen_push"),
            (TipoAviso::Asignacion, "asignacion_push"),
            (TipoAviso::Previo, "previo_push"),
            (TipoAviso::Semanal, "semanal_push"),
            (TipoAviso::Prueba, "prueba_push"),
        ];
        for (tipo, texto) in pares {
            assert_eq!(tipo.en_push().como_texto(), texto, "{tipo:?}");
            // Ya es de notificación: no se duplica el sufijo.
            assert_eq!(tipo.en_push().en_push(), tipo.en_push(), "{tipo:?}");
        }
    }

    #[test]
    fn solo_los_cuatro_avisos_de_correo_cuentan_para_el_tope() {
        let textos: Vec<&str> = TIPOS_DEL_TOPE.iter().map(|t| t.como_texto()).collect();
        assert_eq!(textos, ["resumen", "previo", "asignacion", "semanal"]);
    }
}
