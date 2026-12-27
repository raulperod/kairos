//! Días hábiles: la lista de festivos, a qué día pasa una fecha que cae en uno y los descansos
//! obligatorios. Los choques entre fechas y las pausas no se deciden aquí.

use super::regla::Regla;
use chrono::{Datelike, Days, NaiveDate, Weekday};
use std::collections::BTreeMap;

/// Días que se buscan, como mucho, para hallar un día hábil.
pub(super) const TOPE_DIAS: u64 = 31;

/// Día en que la oficina no abre.
#[derive(Debug, Clone, PartialEq)]
pub struct Festivo {
    pub fecha: NaiveDate,
    pub nombre: String,
    /// Día local en que se agregó: `anterior` no manda nada antes de él.
    pub agregado_el: NaiveDate,
}

/// Lista de festivos, ordenada por fecha.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Festivos(BTreeMap<NaiveDate, Festivo>);

impl Festivos {
    pub fn de(lista: Vec<Festivo>) -> Festivos {
        Festivos(lista.into_iter().map(|f| (f.fecha, f)).collect())
    }

    /// El festivo de ese día, si lo es.
    pub fn en(&self, dia: NaiveDate) -> Option<&Festivo> {
        self.0.get(&dia)
    }

    /// De lunes a viernes y no festivo.
    pub fn es_habil(&self, dia: NaiveDate) -> bool {
        !es_fin_de_semana(dia) && self.en(dia).is_none()
    }

    /// Festivos de [desde, hasta], ascendentes. Vacío si desde > hasta.
    pub fn entre(&self, desde: NaiveDate, hasta: NaiveDate) -> impl Iterator<Item = &Festivo> {
        self.0
            .range(desde..)
            .map(|(_, festivo)| festivo)
            .take_while(move |festivo| festivo.fecha <= hasta)
    }
}

/// Qué pasa con una fecha que cae en día no hábil.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SiNoHabil {
    /// Se hace ese día.
    Igual,
    /// No toca esa vez.
    Saltar,
    /// Pasa al día hábil siguiente.
    Siguiente,
    /// Pasa al día hábil anterior.
    Anterior,
}

impl SiNoHabil {
    pub fn desde_texto(texto: &str) -> Option<Self> {
        match texto {
            "igual" => Some(SiNoHabil::Igual),
            "saltar" => Some(SiNoHabil::Saltar),
            "siguiente" => Some(SiNoHabil::Siguiente),
            "anterior" => Some(SiNoHabil::Anterior),
            _ => None,
        }
    }

    pub fn como_texto(self) -> &'static str {
        match self {
            SiNoHabil::Igual => "igual",
            SiNoHabil::Saltar => "saltar",
            SiNoHabil::Siguiente => "siguiente",
            SiNoHabil::Anterior => "anterior",
        }
    }
}

/// A dónde va una fecha de la regla.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Destino {
    /// Se queda en su día.
    Queda,
    /// No se genera.
    Salta,
    /// Toca en otro día, que siempre es hábil.
    Pasa(NaiveDate),
}

/// A dónde va la fecha `original` de una serie que empieza en `inicio`. No mira los choques con
/// otras fechas ni las pausas.
pub fn destino(
    regla: &Regla,
    si: SiNoHabil,
    festivos: &Festivos,
    inicio: NaiveDate,
    original: NaiveDate,
) -> Destino {
    let no_habil = festivos.en(original).is_some()
        || (regla.le_afecta_fin_de_semana() && es_fin_de_semana(original));
    if matches!(regla, Regla::Unica) || !no_habil {
        return Destino::Queda;
    }
    let nuevo = match si {
        SiNoHabil::Igual => return Destino::Queda,
        SiNoHabil::Saltar => return Destino::Salta,
        SiNoHabil::Siguiente => siguiente_habil(festivos, original),
        SiNoHabil::Anterior => anterior_habil(festivos, original).and_then(|atras| {
            if atras.dia < inicio || atras.antes_de_agregarlo() {
                siguiente_habil(festivos, original)
            } else {
                Some(atras.dia)
            }
        }),
    };
    nuevo.map_or(Destino::Queda, Destino::Pasa)
}

/// Por qué el día no es hábil: el nombre del festivo, `"sábado"` o `"domingo"`.
pub fn motivo(festivos: &Festivos, original: NaiveDate) -> Option<String> {
    if let Some(festivo) = festivos.en(original) {
        return Some(festivo.nombre.clone());
    }
    match original.weekday() {
        Weekday::Sat => Some("sábado".to_string()),
        Weekday::Sun => Some("domingo".to_string()),
        _ => None,
    }
}

/// Motivo por el que un festivo ya no se puede quitar.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MotivoNoQuitar {
    /// Es de hoy o ya pasó.
    NoEsFuturo,
    /// Ya pasó el día hábil al que mandaba las actividades con `anterior`.
    YaSeAdelanto,
}

/// Si el festivo de `fecha` todavía se puede quitar.
pub fn se_puede_quitar(
    festivos: &Festivos,
    fecha: NaiveDate,
    hoy: NaiveDate,
) -> Result<(), MotivoNoQuitar> {
    if fecha <= hoy {
        return Err(MotivoNoQuitar::NoEsFuturo);
    }
    match anterior_habil(festivos, fecha) {
        Some(atras) if atras.dia < hoy && !atras.antes_de_agregarlo() => {
            Err(MotivoNoQuitar::YaSeAdelanto)
        }
        _ => Ok(()),
    }
}

/// Descansos obligatorios del artículo 74 de la Ley Federal del Trabajo en `anio`, ascendentes.
/// No incluye las jornadas electorales.
pub fn obligatorios(anio: i32) -> Vec<(NaiveDate, &'static str)> {
    let dia = |mes, dia| NaiveDate::from_ymd_opt(anio, mes, dia);
    let lunes = |mes, n| NaiveDate::from_weekday_of_month_opt(anio, mes, Weekday::Mon, n);
    // La transmisión del Poder Ejecutivo es cada seis años, desde 2024.
    let transmision = if anio >= 2024 && (anio - 2024) % 6 == 0 {
        dia(10, 1)
    } else {
        None
    };
    [
        (dia(1, 1), "Año Nuevo"),
        (lunes(2, 1), "Día de la Constitución"),
        (lunes(3, 3), "Natalicio de Benito Juárez"),
        (dia(5, 1), "Día del Trabajo"),
        (dia(9, 16), "Día de la Independencia"),
        (transmision, "Transmisión del Poder Ejecutivo"),
        (lunes(11, 3), "Día de la Revolución"),
        (dia(12, 25), "Navidad"),
    ]
    .into_iter()
    .filter_map(|(fecha, nombre)| fecha.map(|f| (f, nombre)))
    .collect()
}

fn es_fin_de_semana(dia: NaiveDate) -> bool {
    matches!(dia.weekday(), Weekday::Sat | Weekday::Sun)
}

/// Primer día hábil posterior a `original`, dentro del tope.
fn siguiente_habil(festivos: &Festivos, original: NaiveDate) -> Option<NaiveDate> {
    (1..=TOPE_DIAS)
        .filter_map(|n| original.checked_add_days(Days::new(n)))
        .find(|dia| festivos.es_habil(*dia))
}

/// Resultado de buscar hacia atrás un día hábil.
struct Atras {
    dia: NaiveDate,
    /// El `agregado_el` más reciente de los festivos recorridos, contando el de partida.
    agregado: Option<NaiveDate>,
}

impl Atras {
    /// Si el día hallado ya había pasado cuando se agregó alguno de los festivos recorridos.
    fn antes_de_agregarlo(&self) -> bool {
        self.agregado.is_some_and(|agregado| self.dia < agregado)
    }
}

/// Último día hábil anterior a `original`, dentro del tope. Lo comparten `destino` y
/// `se_puede_quitar` para que no puedan discrepar.
fn anterior_habil(festivos: &Festivos, original: NaiveDate) -> Option<Atras> {
    let mut agregado = festivos.en(original).map(|f| f.agregado_el);
    for n in 1..=TOPE_DIAS {
        let dia = original.checked_sub_days(Days::new(n))?;
        if festivos.es_habil(dia) {
            return Some(Atras { dia, agregado });
        }
        agregado = agregado.max(festivos.en(dia).map(|f| f.agregado_el));
    }
    None
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::recurrencia::util_pruebas::f;
    use crate::recurrencia::{DiasSemana, Posicion, Regla};
    use chrono::{Days, NaiveDate, Weekday};

    fn festivo(fecha: &str, agregado_el: &str) -> Festivo {
        Festivo {
            fecha: f(fecha),
            nombre: format!("Festivo {fecha}"),
            agregado_el: f(agregado_el),
        }
    }

    /// Lunes 1 de febrero, lunes 15 de marzo, sábado 1 de mayo y jueves 16 de septiembre de 2027.
    fn de_apoyo() -> Festivos {
        Festivos::de(
            ["2027-02-01", "2027-03-15", "2027-05-01", "2027-09-16"]
                .into_iter()
                .map(|d| festivo(d, "2026-12-01"))
                .collect(),
        )
    }

    fn dia_15() -> Regla {
        Regla::MensualDia {
            intervalo: 1,
            dia: 15,
        }
    }

    fn semanal(dia: Weekday) -> Regla {
        Regla::Semanal {
            intervalo: 1,
            dias: DiasSemana::de(&[dia]),
        }
    }

    /// `destino` de una serie que inició el 1 de enero de 2027.
    fn pasa(regla: &Regla, si: SiNoHabil, festivos: &Festivos, original: &str) -> Destino {
        destino(regla, si, festivos, f("2027-01-01"), f(original))
    }

    fn al(dia: &str) -> Destino {
        Destino::Pasa(f(dia))
    }

    #[test]
    fn consulta_de_la_lista() {
        let festivos = de_apoyo();
        assert_eq!(
            festivos.en(f("2027-03-15")),
            Some(&festivo("2027-03-15", "2026-12-01"))
        );
        assert_eq!(festivos.en(f("2027-03-16")), None);
        assert!(festivos.es_habil(f("2027-03-16")));
        for no_habil in ["2027-03-15", "2027-03-13", "2027-03-14"] {
            assert!(!festivos.es_habil(f(no_habil)), "{no_habil}");
        }
        let entre = |desde, hasta| -> Vec<NaiveDate> {
            festivos
                .entre(f(desde), f(hasta))
                .map(|x| x.fecha)
                .collect()
        };
        assert_eq!(
            entre("2027-02-01", "2027-03-15"),
            vec![f("2027-02-01"), f("2027-03-15")]
        );
        assert_eq!(entre("2027-03-16", "2027-02-01"), Vec::<NaiveDate>::new());
    }

    #[test]
    fn si_no_habil_ida_y_vuelta() {
        for (si, texto) in [
            (SiNoHabil::Igual, "igual"),
            (SiNoHabil::Saltar, "saltar"),
            (SiNoHabil::Siguiente, "siguiente"),
            (SiNoHabil::Anterior, "anterior"),
        ] {
            assert_eq!(si.como_texto(), texto);
            assert_eq!(SiNoHabil::desde_texto(texto), Some(si));
        }
        assert_eq!(SiNoHabil::desde_texto("Igual"), None);
        assert_eq!(SiNoHabil::desde_texto(""), None);
    }

    #[test]
    fn siguiente_con_dia_fijo() {
        let festivos = de_apoyo();
        let en = |d| pasa(&dia_15(), SiNoHabil::Siguiente, &festivos, d);
        assert_eq!(en("2027-03-15"), al("2027-03-16"));
        assert_eq!(en("2027-05-15"), al("2027-05-17"));
        assert_eq!(en("2027-08-15"), al("2027-08-16"));
        assert_eq!(en("2027-01-15"), Destino::Queda);
    }

    #[test]
    fn anterior_con_dia_fijo() {
        let festivos = de_apoyo();
        let en = |d| pasa(&dia_15(), SiNoHabil::Anterior, &festivos, d);
        assert_eq!(en("2027-03-15"), al("2027-03-12"));
        assert_eq!(en("2027-05-15"), al("2027-05-14"));
    }

    #[test]
    fn anterior_no_cae_antes_de_agregarlo() {
        let agregado = |el| Festivos::de(vec![festivo("2027-03-15", el)]);
        let en = |el| pasa(&dia_15(), SiNoHabil::Anterior, &agregado(el), "2027-03-15");
        assert_eq!(en("2027-03-14"), al("2027-03-16"));
        assert_eq!(en("2027-03-12"), al("2027-03-12"));
    }

    #[test]
    fn anterior_usa_el_agregado_mas_reciente_del_tramo() {
        let festivos = Festivos::de(vec![
            festivo("2027-03-15", "2027-03-14"),
            festivo("2027-03-16", "2026-12-01"),
        ]);
        let regla = semanal(Weekday::Tue);
        assert_eq!(
            pasa(&regla, SiNoHabil::Anterior, &festivos, "2027-03-16"),
            al("2027-03-17")
        );

        // Se parte de un sábado que no es festivo: cuenta el del viernes que se recorre.
        let festivos = Festivos::de(vec![festivo("2027-03-12", "2027-03-12")]);
        let dia_13 = Regla::MensualDia {
            intervalo: 1,
            dia: 13,
        };
        assert_eq!(
            pasa(&dia_13, SiNoHabil::Anterior, &festivos, "2027-03-13"),
            al("2027-03-15")
        );
    }

    #[test]
    fn anterior_no_cae_antes_del_inicio() {
        let inicio = f("2027-03-15");
        assert_eq!(
            destino(&dia_15(), SiNoHabil::Anterior, &de_apoyo(), inicio, inicio),
            al("2027-03-16")
        );
        assert_eq!(
            destino(
                &dia_15(),
                SiNoHabil::Anterior,
                &de_apoyo(),
                f("2027-03-12"),
                inicio
            ),
            al("2027-03-12")
        );
    }

    #[test]
    fn semanal_respeta_el_sabado_marcado() {
        let festivos = de_apoyo();
        let en = |d| pasa(&semanal(Weekday::Sat), SiNoHabil::Siguiente, &festivos, d);
        assert_eq!(en("2027-05-08"), Destino::Queda);
        assert_eq!(en("2027-05-01"), al("2027-05-03"));
    }

    #[test]
    fn posicion_solo_reacciona_a_festivos() {
        let regla = Regla::MensualPosicion {
            intervalo: 1,
            posicion: Posicion::Primero,
            dias: DiasSemana::de(&[Weekday::Sat]),
        };
        let festivos = de_apoyo();
        let en = |d| pasa(&regla, SiNoHabil::Siguiente, &festivos, d);
        assert_eq!(en("2027-06-05"), Destino::Queda);
        assert_eq!(en("2027-05-01"), al("2027-05-03"));
    }

    #[test]
    fn saltar_solo_festivos_en_semanal() {
        let festivos = de_apoyo();
        let lunes = semanal(Weekday::Mon);
        let en = |regla: &Regla, d| pasa(regla, SiNoHabil::Saltar, &festivos, d);
        assert_eq!(en(&lunes, "2027-02-01"), Destino::Salta);
        assert_eq!(en(&lunes, "2027-02-08"), Destino::Queda);
        assert_eq!(en(&dia_15(), "2027-05-15"), Destino::Salta);
    }

    #[test]
    fn sin_dia_habil_en_31_dias_queda() {
        let primero = f("2027-06-01");
        let festivos = Festivos::de(
            (0..40)
                .map(|n| {
                    let dia = primero + Days::new(n);
                    festivo(&dia.to_string(), "2026-12-01")
                })
                .collect(),
        );
        assert_eq!(
            pasa(&dia_15(), SiNoHabil::Siguiente, &festivos, "2027-06-01"),
            Destino::Queda
        );
        assert_eq!(
            pasa(&dia_15(), SiNoHabil::Anterior, &festivos, "2027-07-10"),
            Destino::Queda
        );
    }

    #[test]
    fn busca_justo_hasta_31_dias() {
        // Del martes 1 de junio al jueves 1 de julio: el primer día hábil queda a 31 días.
        let festivos = Festivos::de(
            (0..31)
                .map(|n| {
                    let dia = f("2027-06-01") + Days::new(n);
                    festivo(&dia.to_string(), "2026-12-01")
                })
                .collect(),
        );
        assert_eq!(
            pasa(&dia_15(), SiNoHabil::Siguiente, &festivos, "2027-06-01"),
            al("2027-07-02")
        );
        assert_eq!(
            pasa(&dia_15(), SiNoHabil::Anterior, &festivos, "2027-07-01"),
            al("2027-05-31")
        );
    }

    #[test]
    fn a_32_dias_ya_no_busca() {
        let seguidos = |primero: &str| {
            Festivos::de(
                (0..32)
                    .map(|n| {
                        let dia = f(primero) + Days::new(n);
                        festivo(&dia.to_string(), "2026-12-01")
                    })
                    .collect(),
            )
        };
        // Del viernes 4 de junio: el primer día hábil es el martes 6 de julio, a 32 días.
        assert_eq!(
            pasa(
                &dia_15(),
                SiNoHabil::Siguiente,
                &seguidos("2027-06-04"),
                "2027-06-04"
            ),
            Destino::Queda
        );
        // Al viernes 2 de julio: el día hábil anterior es el lunes 31 de mayo, a 32 días.
        assert_eq!(
            pasa(
                &dia_15(),
                SiNoHabil::Anterior,
                &seguidos("2027-06-01"),
                "2027-07-02"
            ),
            Destino::Queda
        );
    }

    #[test]
    fn unica_e_igual_nunca_cambian() {
        let festivos = de_apoyo();
        for si in [
            SiNoHabil::Igual,
            SiNoHabil::Saltar,
            SiNoHabil::Siguiente,
            SiNoHabil::Anterior,
        ] {
            assert_eq!(
                pasa(&Regla::Unica, si, &festivos, "2027-03-15"),
                Destino::Queda,
                "{si:?}"
            );
        }
        for original in ["2027-03-15", "2027-05-15"] {
            assert_eq!(
                pasa(&dia_15(), SiNoHabil::Igual, &festivos, original),
                Destino::Queda
            );
        }
    }

    #[test]
    fn motivo_del_dia_no_habil() {
        let festivos = de_apoyo();
        let de = |d| motivo(&festivos, f(d));
        // El nombre del festivo gana aunque caiga en sábado.
        assert_eq!(de("2027-05-01").as_deref(), Some("Festivo 2027-05-01"));
        assert_eq!(de("2027-05-15").as_deref(), Some("sábado"));
        assert_eq!(de("2027-08-15").as_deref(), Some("domingo"));
        assert_eq!(de("2027-08-16"), None);
    }

    #[test]
    fn quitar() {
        let puede = |agregado_el, hoy| {
            let festivos = Festivos::de(vec![festivo("2027-03-15", agregado_el)]);
            se_puede_quitar(&festivos, f("2027-03-15"), f(hoy))
        };
        assert_eq!(
            puede("2026-12-01", "2027-03-13"),
            Err(MotivoNoQuitar::YaSeAdelanto)
        );
        assert_eq!(puede("2027-03-13", "2027-03-13"), Ok(()));
        assert_eq!(puede("2026-12-01", "2027-03-12"), Ok(()));
        for hoy in ["2027-03-15", "2027-03-16"] {
            assert_eq!(puede("2026-12-01", hoy), Err(MotivoNoQuitar::NoEsFuturo));
        }
    }

    #[test]
    fn obligatorios_2027_a_2030() {
        let fechas = |anio| -> Vec<String> {
            obligatorios(anio)
                .iter()
                .map(|(d, _)| d.to_string()[5..].to_string())
                .collect()
        };
        assert_eq!(
            fechas(2027),
            [
                "01-01", "02-01", "03-15", "05-01", "09-16", "11-15", "12-25"
            ]
        );
        assert_eq!(
            fechas(2028),
            [
                "01-01", "02-07", "03-20", "05-01", "09-16", "11-20", "12-25"
            ]
        );
        assert_eq!(
            fechas(2029),
            [
                "01-01", "02-05", "03-19", "05-01", "09-16", "11-19", "12-25"
            ]
        );
        assert_eq!(
            fechas(2030),
            [
                "01-01", "02-04", "03-18", "05-01", "09-16", "10-01", "11-18", "12-25"
            ]
        );
        let nombres: Vec<&str> = obligatorios(2030).iter().map(|(_, n)| *n).collect();
        assert_eq!(
            nombres,
            [
                "Año Nuevo",
                "Día de la Constitución",
                "Natalicio de Benito Juárez",
                "Día del Trabajo",
                "Día de la Independencia",
                "Transmisión del Poder Ejecutivo",
                "Día de la Revolución",
                "Navidad",
            ]
        );
    }
}
