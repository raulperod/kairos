//! Tipos de regla de recurrencia y su validación.

use super::habiles::SiNoHabil;
use chrono::{NaiveDate, Weekday};

/// Intervalo máximo permitido (cada N días, semanas o meses).
const INTERVALO_MAXIMO: i64 = 1000;

/// Plazo más largo permitido para cualquier regla, en días.
pub const PLAZO_MAXIMO: u32 = 31;

/// Conjunto de días de la semana como máscara de bits (bit 0 = lunes … bit 6 = domingo).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DiasSemana(u8);

impl DiasSemana {
    /// Crea el conjunto desde bits; 0 o mayor que 127 es `DiasVacios`.
    pub fn desde_bits(bits: u8) -> Result<Self, ErrorRegla> {
        if bits == 0 || bits > 127 {
            return Err(ErrorRegla::DiasVacios);
        }
        Ok(DiasSemana(bits))
    }

    /// Crea el conjunto desde una lista de días.
    pub fn de(dias: &[Weekday]) -> Self {
        let bits = dias
            .iter()
            .fold(0u8, |acc, d| acc | (1 << d.num_days_from_monday()));
        DiasSemana(bits)
    }

    /// Indica si el día está en el conjunto.
    pub fn contiene(&self, dia: Weekday) -> bool {
        self.0 & (1 << dia.num_days_from_monday()) != 0
    }

    /// Máscara de bits del conjunto.
    pub fn bits(&self) -> u8 {
        self.0
    }
}

/// Posición de un día dentro del mes (BD: 1, 2, 3, 4, -1).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Posicion {
    Primero,
    Segundo,
    Tercero,
    Cuarto,
    Ultimo,
}

impl Posicion {
    fn desde_numero(n: i64) -> Option<Self> {
        match n {
            1 => Some(Posicion::Primero),
            2 => Some(Posicion::Segundo),
            3 => Some(Posicion::Tercero),
            4 => Some(Posicion::Cuarto),
            -1 => Some(Posicion::Ultimo),
            _ => None,
        }
    }

    fn a_numero(self) -> i64 {
        match self {
            Posicion::Primero => 1,
            Posicion::Segundo => 2,
            Posicion::Tercero => 3,
            Posicion::Cuarto => 4,
            Posicion::Ultimo => -1,
        }
    }
}

/// Regla de recurrencia ya validada.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Regla {
    Unica,
    Diaria {
        intervalo: u32,
    },
    Semanal {
        intervalo: u32,
        dias: DiasSemana,
    },
    MensualDia {
        intervalo: u32,
        dia: u32,
    },
    MensualPosicion {
        intervalo: u32,
        posicion: Posicion,
        dias: DiasSemana,
    },
    Anual {
        mes: u32,
        dia: u32,
    },
}

/// Motivo por el que una regla es inválida.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorRegla {
    TipoDesconocido,
    IntervaloInvalido,
    DiasVacios,
    DiaMesInvalido,
    MesInvalido,
    PosicionInvalida,
    FechaInexistente,
    RangoInvalido,
}

impl ErrorRegla {
    /// Nombre de la columna/campo al que corresponde el error.
    pub fn campo(&self) -> &'static str {
        match self {
            ErrorRegla::TipoDesconocido => "regla_tipo",
            ErrorRegla::IntervaloInvalido => "regla_intervalo",
            ErrorRegla::DiasVacios => "regla_dias_semana",
            ErrorRegla::DiaMesInvalido | ErrorRegla::FechaInexistente => "regla_dia_mes",
            ErrorRegla::MesInvalido => "regla_mes",
            ErrorRegla::PosicionInvalida => "regla_posicion",
            ErrorRegla::RangoInvalido => "fecha_fin",
        }
    }

    /// Mensaje breve en español para el usuario final.
    pub fn mensaje(&self) -> &'static str {
        match self {
            ErrorRegla::TipoDesconocido => "El tipo de repetición no es válido.",
            ErrorRegla::IntervaloInvalido => "El intervalo debe estar entre 1 y 1000.",
            ErrorRegla::DiasVacios => "Elige al menos un día de la semana.",
            ErrorRegla::DiaMesInvalido => "El día del mes debe estar entre 1 y 31.",
            ErrorRegla::MesInvalido => "El mes debe estar entre 1 y 12.",
            ErrorRegla::PosicionInvalida => {
                "La posición debe ser primero, segundo, tercero, cuarto o último."
            }
            ErrorRegla::FechaInexistente => "Esa fecha no existe en el calendario.",
            ErrorRegla::RangoInvalido => "La fecha de fin no puede ser anterior a la de inicio.",
        }
    }
}

/// Representación plana de una regla, tal como se guarda en la base de datos.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CamposRegla {
    pub tipo: String,
    pub intervalo: Option<i64>,
    pub dias_semana: Option<i64>,
    pub dia_mes: Option<i64>,
    pub posicion: Option<i64>,
    pub mes: Option<i64>,
}

fn validar_intervalo(valor: Option<i64>) -> Result<u32, ErrorRegla> {
    match valor {
        Some(n) if (1..=INTERVALO_MAXIMO).contains(&n) => Ok(n as u32),
        _ => Err(ErrorRegla::IntervaloInvalido),
    }
}

fn validar_dias(valor: Option<i64>) -> Result<DiasSemana, ErrorRegla> {
    match valor {
        Some(n) if (1..=127).contains(&n) => DiasSemana::desde_bits(n as u8),
        _ => Err(ErrorRegla::DiasVacios),
    }
}

fn validar_dia_mes(valor: Option<i64>) -> Result<u32, ErrorRegla> {
    match valor {
        Some(n) if (1..=31).contains(&n) => Ok(n as u32),
        _ => Err(ErrorRegla::DiaMesInvalido),
    }
}

impl Regla {
    /// Construye y valida una regla desde sus campos planos.
    pub fn desde_campos(c: &CamposRegla) -> Result<Regla, ErrorRegla> {
        match c.tipo.as_str() {
            "unica" => Ok(Regla::Unica),
            "diaria" => Ok(Regla::Diaria {
                intervalo: validar_intervalo(c.intervalo)?,
            }),
            "semanal" => Ok(Regla::Semanal {
                intervalo: validar_intervalo(c.intervalo)?,
                dias: validar_dias(c.dias_semana)?,
            }),
            "mensual_dia" => Ok(Regla::MensualDia {
                intervalo: validar_intervalo(c.intervalo)?,
                dia: validar_dia_mes(c.dia_mes)?,
            }),
            "mensual_posicion" => Ok(Regla::MensualPosicion {
                intervalo: validar_intervalo(c.intervalo)?,
                posicion: c
                    .posicion
                    .and_then(Posicion::desde_numero)
                    .ok_or(ErrorRegla::PosicionInvalida)?,
                dias: validar_dias(c.dias_semana)?,
            }),
            "anual" => {
                let mes = match c.mes {
                    Some(n) if (1..=12).contains(&n) => n as u32,
                    _ => return Err(ErrorRegla::MesInvalido),
                };
                let dia = validar_dia_mes(c.dia_mes)?;
                // 2024 es bisiesto: el 29 de febrero es válido, el 30 no.
                if NaiveDate::from_ymd_opt(2024, mes, dia).is_none() {
                    return Err(ErrorRegla::FechaInexistente);
                }
                Ok(Regla::Anual { mes, dia })
            }
            _ => Err(ErrorRegla::TipoDesconocido),
        }
    }

    /// Convierte la regla a campos planos; los que el tipo no usa quedan en `None`.
    pub fn a_campos(&self) -> CamposRegla {
        let mut c = CamposRegla {
            tipo: String::new(),
            intervalo: None,
            dias_semana: None,
            dia_mes: None,
            posicion: None,
            mes: None,
        };
        match self {
            Regla::Unica => c.tipo = "unica".to_string(),
            Regla::Diaria { intervalo } => {
                c.tipo = "diaria".to_string();
                c.intervalo = Some(i64::from(*intervalo));
            }
            Regla::Semanal { intervalo, dias } => {
                c.tipo = "semanal".to_string();
                c.intervalo = Some(i64::from(*intervalo));
                c.dias_semana = Some(i64::from(dias.bits()));
            }
            Regla::MensualDia { intervalo, dia } => {
                c.tipo = "mensual_dia".to_string();
                c.intervalo = Some(i64::from(*intervalo));
                c.dia_mes = Some(i64::from(*dia));
            }
            Regla::MensualPosicion {
                intervalo,
                posicion,
                dias,
            } => {
                c.tipo = "mensual_posicion".to_string();
                c.intervalo = Some(i64::from(*intervalo));
                c.posicion = Some(posicion.a_numero());
                c.dias_semana = Some(i64::from(dias.bits()));
            }
            Regla::Anual { mes, dia } => {
                c.tipo = "anual".to_string();
                c.mes = Some(i64::from(*mes));
                c.dia_mes = Some(i64::from(*dia));
            }
        }
        c
    }

    /// Si la actividad arrastra pendientes por defecto: `false` solo para `Diaria`.
    pub fn arrastrar_por_defecto(&self) -> bool {
        !matches!(self, Regla::Diaria { .. })
    }

    /// Qué hace la actividad en día no hábil si no se elige otra cosa.
    pub fn si_no_habil_por_defecto(&self) -> SiNoHabil {
        match self {
            Regla::Unica => SiNoHabil::Igual,
            Regla::Diaria { .. } | Regla::Semanal { .. } => SiNoHabil::Saltar,
            Regla::MensualDia { .. } | Regla::MensualPosicion { .. } | Regla::Anual { .. } => {
                SiNoHabil::Siguiente
            }
        }
    }

    /// Si el sábado y el domingo cuentan como no hábiles. En las demás reglas el día de la semana
    /// se eligió a propósito (o la regla es «cada día») y solo cuentan los festivos.
    pub fn le_afecta_fin_de_semana(&self) -> bool {
        matches!(self, Regla::MensualDia { .. } | Regla::Anual { .. })
    }
}

/// Plazo más largo (en días) que admite la regla: el menor hueco entre dos fechas consecutivas
/// que genera, así nunca hay dos ocurrencias de la misma serie vivas a la vez. Tope de 31.
pub fn plazo_maximo(regla: &Regla) -> u32 {
    let maximo = match regla {
        Regla::Unica | Regla::Anual { .. } => PLAZO_MAXIMO,
        Regla::Diaria { intervalo } => *intervalo,
        Regla::Semanal { intervalo, dias } => {
            // Días marcados como desplazamiento desde el lunes, dentro de un ciclo de 7·intervalo.
            let marcados: Vec<u32> = (0..7).filter(|d| dias.bits() & (1 << d) != 0).collect();
            let ciclo = intervalo.saturating_mul(7);
            let (Some(primero), Some(ultimo)) = (marcados.first(), marcados.last()) else {
                return PLAZO_MAXIMO;
            };
            // El salto del último marcado al primero del ciclo siguiente también es un hueco.
            marcados
                .windows(2)
                .map(|par| par[1] - par[0])
                .chain([ciclo - ultimo + primero])
                .min()
                .unwrap_or(ciclo)
        }
        Regla::MensualDia { intervalo, .. } | Regla::MensualPosicion { intervalo, .. } => {
            intervalo.saturating_mul(28)
        }
    };
    maximo.min(PLAZO_MAXIMO)
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use chrono::Weekday;

    fn campos(tipo: &str) -> CamposRegla {
        CamposRegla {
            tipo: tipo.to_string(),
            intervalo: None,
            dias_semana: None,
            dia_mes: None,
            posicion: None,
            mes: None,
        }
    }

    #[test]
    fn tipo_desconocido() {
        assert_eq!(
            Regla::desde_campos(&campos("quincenal")),
            Err(ErrorRegla::TipoDesconocido)
        );
    }

    #[test]
    fn intervalo_cero() {
        let mut c = campos("diaria");
        c.intervalo = Some(0);
        assert_eq!(Regla::desde_campos(&c), Err(ErrorRegla::IntervaloInvalido));
    }

    #[test]
    fn intervalo_ausente_o_negativo() {
        let mut c = campos("diaria");
        assert_eq!(Regla::desde_campos(&c), Err(ErrorRegla::IntervaloInvalido));
        c.intervalo = Some(-1);
        assert_eq!(Regla::desde_campos(&c), Err(ErrorRegla::IntervaloInvalido));
        c.intervalo = Some(1001);
        assert_eq!(Regla::desde_campos(&c), Err(ErrorRegla::IntervaloInvalido));
    }

    #[test]
    fn semanal_sin_dias() {
        let mut c = campos("semanal");
        c.intervalo = Some(1);
        c.dias_semana = Some(0);
        assert_eq!(Regla::desde_campos(&c), Err(ErrorRegla::DiasVacios));
        c.dias_semana = None;
        assert_eq!(Regla::desde_campos(&c), Err(ErrorRegla::DiasVacios));
        c.dias_semana = Some(128);
        assert_eq!(Regla::desde_campos(&c), Err(ErrorRegla::DiasVacios));
    }

    #[test]
    fn dia_mes_fuera_de_rango() {
        let mut c = campos("mensual_dia");
        c.intervalo = Some(1);
        for d in [0, 32] {
            c.dia_mes = Some(d);
            assert_eq!(Regla::desde_campos(&c), Err(ErrorRegla::DiaMesInvalido));
        }
        c.dia_mes = None;
        assert_eq!(Regla::desde_campos(&c), Err(ErrorRegla::DiaMesInvalido));
    }

    #[test]
    fn anual_30_de_febrero() {
        let mut c = campos("anual");
        c.mes = Some(2);
        c.dia_mes = Some(30);
        assert_eq!(Regla::desde_campos(&c), Err(ErrorRegla::FechaInexistente));
        c.dia_mes = Some(32);
        assert_eq!(Regla::desde_campos(&c), Err(ErrorRegla::DiaMesInvalido));
    }

    #[test]
    fn anual_29_de_febrero_es_valida() {
        let mut c = campos("anual");
        c.mes = Some(2);
        c.dia_mes = Some(29);
        assert_eq!(
            Regla::desde_campos(&c),
            Ok(Regla::Anual { mes: 2, dia: 29 })
        );
    }

    #[test]
    fn anual_mes_13() {
        let mut c = campos("anual");
        c.mes = Some(13);
        c.dia_mes = Some(1);
        assert_eq!(Regla::desde_campos(&c), Err(ErrorRegla::MesInvalido));
    }

    #[test]
    fn posicion_5() {
        let mut c = campos("mensual_posicion");
        c.intervalo = Some(1);
        c.dias_semana = Some(1);
        for p in [5, 0] {
            c.posicion = Some(p);
            assert_eq!(Regla::desde_campos(&c), Err(ErrorRegla::PosicionInvalida));
        }
    }

    fn una_de_cada_tipo() -> Vec<Regla> {
        vec![
            Regla::Unica,
            Regla::Diaria { intervalo: 3 },
            Regla::Semanal {
                intervalo: 2,
                dias: DiasSemana::de(&[Weekday::Mon, Weekday::Fri]),
            },
            Regla::MensualDia {
                intervalo: 1,
                dia: 31,
            },
            Regla::MensualPosicion {
                intervalo: 1,
                posicion: Posicion::Ultimo,
                dias: DiasSemana::de(&[Weekday::Sun]),
            },
            Regla::Anual { mes: 2, dia: 29 },
        ]
    }

    #[test]
    fn ida_y_vuelta() {
        for r in una_de_cada_tipo() {
            assert_eq!(Regla::desde_campos(&r.a_campos()), Ok(r));
        }
    }

    #[test]
    fn campos_no_usados_quedan_en_none() {
        let c = Regla::Unica.a_campos();
        assert_eq!(c, campos("unica"));
        let c = Regla::Anual { mes: 5, dia: 7 }.a_campos();
        assert_eq!(c.intervalo, None);
        assert_eq!(c.dias_semana, None);
        assert_eq!(c.posicion, None);
    }

    #[test]
    fn dias_semana_bits() {
        let d = DiasSemana::de(&[Weekday::Mon, Weekday::Thu]);
        assert_eq!(d.bits(), 0b0001001);
        assert!(d.contiene(Weekday::Thu));
        assert!(!d.contiene(Weekday::Sun));
    }

    #[test]
    fn arrastre_por_defecto() {
        for r in una_de_cada_tipo() {
            let esperado = !matches!(r, Regla::Diaria { .. });
            assert_eq!(r.arrastrar_por_defecto(), esperado);
        }
    }

    #[test]
    fn por_defecto() {
        // En el orden de `una_de_cada_tipo`; el segundo dato: si reacciona al fin de semana.
        let esperado = [
            (SiNoHabil::Igual, false),
            (SiNoHabil::Saltar, false),
            (SiNoHabil::Saltar, false),
            (SiNoHabil::Siguiente, true),
            (SiNoHabil::Siguiente, false),
            (SiNoHabil::Siguiente, true),
        ];
        for (r, (si, fin_de_semana)) in una_de_cada_tipo().into_iter().zip(esperado) {
            assert_eq!(r.si_no_habil_por_defecto(), si, "{r:?}");
            assert_eq!(r.le_afecta_fin_de_semana(), fin_de_semana, "{r:?}");
        }
    }

    #[test]
    fn plazo_maximo_por_regla() {
        let semanal = |intervalo, dias: &[Weekday]| Regla::Semanal {
            intervalo,
            dias: DiasSemana::de(dias),
        };
        let todos = [
            Weekday::Mon,
            Weekday::Tue,
            Weekday::Wed,
            Weekday::Thu,
            Weekday::Fri,
            Weekday::Sat,
            Weekday::Sun,
        ];
        let casos = [
            (Regla::Unica, 31),
            (Regla::Diaria { intervalo: 1 }, 1),
            (Regla::Diaria { intervalo: 3 }, 3),
            (semanal(1, &[Weekday::Mon]), 7),
            (semanal(1, &[Weekday::Mon, Weekday::Thu]), 3),
            (semanal(2, &[Weekday::Mon]), 14),
            (semanal(1, &todos), 1),
            (
                Regla::MensualDia {
                    intervalo: 1,
                    dia: 15,
                },
                28,
            ),
            (
                Regla::MensualDia {
                    intervalo: 2,
                    dia: 15,
                },
                31,
            ),
            (Regla::Anual { mes: 3, dia: 15 }, 31),
        ];
        for (regla, maximo) in casos {
            assert_eq!(plazo_maximo(&regla), maximo, "{regla:?}");
        }
    }

    #[test]
    fn error_sabe_su_campo() {
        assert_eq!(ErrorRegla::IntervaloInvalido.campo(), "regla_intervalo");
    }
}
