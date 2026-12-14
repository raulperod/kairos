//! Preferencias de avisos de cada persona y su validación.

use chrono::{NaiveTime, Timelike};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::ErrorApi;
use crate::permisos::Rol;

/// Minutos de anticipación permitidos para el aviso previo.
pub const MINUTOS_PREVIO: [u32; 4] = [5, 15, 30, 60];

/// Hora por defecto del resumen diario.
pub const HORA_RESUMEN: NaiveTime = hora_fija(7, 30);

/// Hora del resumen semanal del equipo (los lunes).
pub const HORA_SEMANAL: NaiveTime = hora_fija(7, 30);

/// Hora constante. Invariante: solo se usa para inicializar `const`, así que se evalúa al
/// compilar; con una hora inválida el `panic!` rompe la compilación y nunca llega a ejecutarse.
const fn hora_fija(h: u32, m: u32) -> NaiveTime {
    match NaiveTime::from_hms_opt(h, m, 0) {
        Some(t) => t,
        None => panic!("hora constante inválida"),
    }
}

/// Campos de los interruptores de notificación en el cuerpo de `PUT /api/yo/avisos`.
pub const CAMPOS_PUSH: [&str; 4] = [
    "resumen_push",
    "asignacion_push",
    "previo_push",
    "semanal_push",
];

/// Interruptores de notificación push por aviso. `None` = la persona aún no los inicializó
/// (columna en `NULL`), y se toma como apagado.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Notificaciones {
    pub resumen: Option<bool>,
    pub asignacion: Option<bool>,
    pub previo: Option<bool>,
    pub semanal: Option<bool>,
}

impl Notificaciones {
    /// `true` si los cuatro interruptores tienen valor.
    pub fn inicializadas(&self) -> bool {
        self.resumen.is_some()
            && self.asignacion.is_some()
            && self.previo.is_some()
            && self.semanal.is_some()
    }

    /// Los cuatro valores de correo de `p`, copiados a la notificación.
    pub fn desde_correo(p: &Preferencias) -> Notificaciones {
        Notificaciones {
            resumen: Some(p.resumen_activo),
            asignacion: Some(p.asignacion_activo),
            previo: Some(p.previo_activo),
            semanal: Some(p.semanal_equipo_activo),
        }
    }
}

/// Qué avisos quiere recibir una persona y cuándo.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Preferencias {
    pub resumen_activo: bool,
    #[serde(with = "hora_hhmm")]
    pub resumen_hora: NaiveTime,
    pub previo_activo: bool,
    pub previo_minutos: u32,
    pub asignacion_activo: bool,
    pub semanal_equipo_activo: bool,
    /// Interruptores de notificación. No van en el `Serialize`: la ruta los agrega al JSON de
    /// `/api/yo/avisos` como `*_push` (`false` mientras estén en `NULL`).
    #[serde(skip)]
    pub notificaciones: Notificaciones,
}

impl Preferencias {
    /// Preferencias de quien nunca las ha guardado (diseño §5.5).
    pub fn por_defecto(rol: Rol) -> Self {
        Preferencias {
            resumen_activo: true,
            resumen_hora: HORA_RESUMEN,
            previo_activo: false,
            previo_minutos: 15,
            asignacion_activo: true,
            semanal_equipo_activo: matches!(rol, Rol::Jefe | Rol::Admin),
            notificaciones: Notificaciones::default(),
        }
    }

    /// Las preferencias como las ve `rol`: un miembro nunca tiene el semanal (ni por correo ni
    /// por notificación), aunque su fila lo guarde de cuando era jefe.
    pub fn segun_el_rol(self, rol: Rol) -> Self {
        let con_semanal = rol != Rol::Miembro;
        Preferencias {
            semanal_equipo_activo: self.semanal_equipo_activo && con_semanal,
            notificaciones: Notificaciones {
                semanal: self.notificaciones.semanal.map(|s| s && con_semanal),
                ..self.notificaciones
            },
            ..self
        }
    }

    /// Las preferencias del canal de notificación: los `*_activo` toman los interruptores push
    /// (`None` = apagado) y la hora del resumen y los minutos del previo son los mismos. Así
    /// `toca_resumen`, `toca_previo` y `toca_semanal` sirven para los dos canales.
    pub fn por_notificacion(&self) -> Preferencias {
        let n = self.notificaciones;
        Preferencias {
            resumen_activo: n.resumen == Some(true),
            previo_activo: n.previo == Some(true),
            asignacion_activo: n.asignacion == Some(true),
            semanal_equipo_activo: n.semanal == Some(true),
            ..self.clone()
        }
    }

    /// Nombres de los campos que difieren de `otras`, en el orden de la pantalla (cada `*_push`
    /// junto a su correo). Un interruptor de notificación sin inicializar cuenta como apagado,
    /// como lo ve la persona. La bitácora guarda solo estos nombres, nunca los valores.
    pub fn campos_cambiados(&self, otras: &Preferencias) -> Vec<&'static str> {
        let (n, o) = (self.notificaciones, otras.notificaciones);
        let distinto = |a: Option<bool>, b: Option<bool>| (a == Some(true)) != (b == Some(true));
        [
            (
                "resumen_activo",
                self.resumen_activo != otras.resumen_activo,
            ),
            ("resumen_push", distinto(n.resumen, o.resumen)),
            ("resumen_hora", self.resumen_hora != otras.resumen_hora),
            ("previo_activo", self.previo_activo != otras.previo_activo),
            ("previo_push", distinto(n.previo, o.previo)),
            (
                "previo_minutos",
                self.previo_minutos != otras.previo_minutos,
            ),
            (
                "asignacion_activo",
                self.asignacion_activo != otras.asignacion_activo,
            ),
            ("asignacion_push", distinto(n.asignacion, o.asignacion)),
            (
                "semanal_equipo_activo",
                self.semanal_equipo_activo != otras.semanal_equipo_activo,
            ),
            ("semanal_push", distinto(n.semanal, o.semanal)),
        ]
        .into_iter()
        .filter_map(|(campo, cambio)| cambio.then_some(campo))
        .collect()
    }

    /// Si el cuerpo no trajo los interruptores de notificación (los cuatro en `None`), toma los
    /// de `guardadas`: es lo que queda en D1 tras guardar, y así lo ven la respuesta y la
    /// bitácora. Si los trajo, mandan los suyos.
    pub fn completar_notificaciones(self, guardadas: &Preferencias) -> Preferencias {
        if self.notificaciones != Notificaciones::default() {
            return self;
        }
        Preferencias {
            notificaciones: guardadas.notificaciones,
            ..self
        }
    }

    /// Valida el cuerpo de `PUT /api/yo/avisos`: exige los seis campos de correo. Los cuatro de
    /// notificación ([`CAMPOS_PUSH`]) van todos o ninguno; sin ellos quedan en `None` y guardar
    /// no los toca.
    pub fn validar(cuerpo: &Value, rol: Rol) -> Result<Preferencias, ErrorApi> {
        let resumen_activo = booleano(cuerpo, "resumen_activo")?;
        let resumen_hora = cuerpo
            .get("resumen_hora")
            .and_then(Value::as_str)
            .and_then(leer_hora)
            .filter(|h| h.minute() % 5 == 0)
            .ok_or_else(|| {
                error(
                    "La hora debe ser HH:MM en múltiplos de 5 minutos",
                    "resumen_hora",
                )
            })?;
        let previo_activo = booleano(cuerpo, "previo_activo")?;
        let previo_minutos = cuerpo
            .get("previo_minutos")
            .and_then(Value::as_u64)
            .and_then(|m| u32::try_from(m).ok())
            .filter(|m| MINUTOS_PREVIO.contains(m))
            .ok_or_else(|| {
                error(
                    "La anticipación debe ser de 5, 15, 30 o 60 minutos",
                    "previo_minutos",
                )
            })?;
        let asignacion_activo = booleano(cuerpo, "asignacion_activo")?;
        let semanal_equipo_activo = booleano(cuerpo, "semanal_equipo_activo")?;
        if semanal_equipo_activo && rol == Rol::Miembro {
            return Err(error(
                "El resumen semanal es solo para jefes y administración",
                "semanal_equipo_activo",
            ));
        }
        let notificaciones = notificaciones(cuerpo, rol)?;
        Ok(Preferencias {
            resumen_activo,
            resumen_hora,
            previo_activo,
            previo_minutos,
            asignacion_activo,
            semanal_equipo_activo,
            notificaciones,
        })
    }
}

/// Los cuatro interruptores de notificación del cuerpo, si trae alguno (entonces los exige
/// todos). `semanal_push` encendido es solo para jefes y administración, como el correo.
fn notificaciones(cuerpo: &Value, rol: Rol) -> Result<Notificaciones, ErrorApi> {
    if !CAMPOS_PUSH.iter().any(|c| cuerpo.get(c).is_some()) {
        return Ok(Notificaciones::default());
    }
    let [resumen, asignacion, previo, semanal] = CAMPOS_PUSH;
    let n = Notificaciones {
        resumen: Some(booleano(cuerpo, resumen)?),
        asignacion: Some(booleano(cuerpo, asignacion)?),
        previo: Some(booleano(cuerpo, previo)?),
        semanal: Some(booleano(cuerpo, semanal)?),
    };
    if n.semanal == Some(true) && rol == Rol::Miembro {
        return Err(error(
            "El resumen semanal es solo para jefes y administración",
            semanal,
        ));
    }
    Ok(n)
}

fn booleano(cuerpo: &Value, campo: &str) -> Result<bool, ErrorApi> {
    cuerpo
        .get(campo)
        .and_then(Value::as_bool)
        .ok_or_else(|| error("Falta el campo o no es sí/no", campo))
}

fn error(mensaje: &str, campo: &str) -> ErrorApi {
    ErrorApi::Validacion {
        mensaje: mensaje.to_string(),
        campo: Some(campo.to_string()),
    }
}

/// Lee `HH:MM` estricto (dos dígitos cada uno).
fn leer_hora(texto: &str) -> Option<NaiveTime> {
    if texto.len() != 5 {
        return None;
    }
    NaiveTime::parse_from_str(texto, "%H:%M").ok()
}

/// La hora viaja como `HH:MM`, igual que la escribe la pantalla.
mod hora_hhmm {
    use chrono::{NaiveTime, Timelike};
    use serde::{Deserialize, Deserializer, Serializer, de::Error};

    pub fn serialize<S: Serializer>(hora: &NaiveTime, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&format!("{:02}:{:02}", hora.hour(), hora.minute()))
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<NaiveTime, D::Error> {
        let texto = String::deserialize(d)?;
        super::leer_hora(&texto).ok_or_else(|| D::Error::custom("hora inválida"))
    }
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::error::ErrorApi;
    use crate::permisos::Rol;
    use serde_json::{Value, json};

    fn hora(h: u32, m: u32) -> NaiveTime {
        NaiveTime::from_hms_opt(h, m, 0).expect("hora de prueba inválida")
    }

    #[test]
    fn campos_cambiados_nombra_solo_lo_que_difiere_en_el_orden_de_la_pantalla() {
        let antes = Preferencias::por_defecto(Rol::Miembro);
        assert!(antes.campos_cambiados(&antes.clone()).is_empty());
        let despues = Preferencias {
            resumen_hora: hora(8, 0),
            previo_minutos: 60,
            semanal_equipo_activo: true,
            ..antes.clone()
        };
        assert_eq!(
            antes.campos_cambiados(&despues),
            ["resumen_hora", "previo_minutos", "semanal_equipo_activo"]
        );
        let todo = Preferencias {
            resumen_activo: false,
            resumen_hora: hora(9, 5),
            previo_activo: true,
            previo_minutos: 5,
            asignacion_activo: false,
            semanal_equipo_activo: true,
            notificaciones: Notificaciones::default(),
        };
        assert_eq!(antes.campos_cambiados(&todo).len(), 6);
    }

    fn cuerpo() -> Value {
        json!({
            "resumen_activo": true, "resumen_hora": "07:30", "previo_activo": false,
            "previo_minutos": 15, "asignacion_activo": true, "semanal_equipo_activo": false
        })
    }

    fn campo_del_error(r: Result<Preferencias, ErrorApi>) -> Option<String> {
        match r {
            Err(ErrorApi::Validacion { campo, .. }) => campo,
            otro => panic!("se esperaba un error de validación, llegó {otro:?}"),
        }
    }

    #[test]
    fn por_defecto_de_un_miembro() {
        let p = Preferencias::por_defecto(Rol::Miembro);
        assert!(p.resumen_activo);
        assert_eq!(p.resumen_hora, hora(7, 30));
        assert!(p.asignacion_activo);
        assert!(!p.previo_activo);
        assert_eq!(p.previo_minutos, 15);
        assert!(!p.semanal_equipo_activo);
    }

    #[test]
    fn por_defecto_de_jefe_y_admin_trae_semanal() {
        assert!(Preferencias::por_defecto(Rol::Jefe).semanal_equipo_activo);
        assert!(Preferencias::por_defecto(Rol::Admin).semanal_equipo_activo);
    }

    #[test]
    fn valida_hora_en_multiplos_de_5() {
        let mut c = cuerpo();
        c["resumen_hora"] = json!("07:32");
        assert_eq!(
            campo_del_error(Preferencias::validar(&c, Rol::Miembro)).as_deref(),
            Some("resumen_hora")
        );
        c["resumen_hora"] = json!("23:55");
        let p = Preferencias::validar(&c, Rol::Miembro).expect("23:55 es válida");
        assert_eq!(p.resumen_hora, hora(23, 55));
        c["resumen_hora"] = json!("7 y media");
        assert_eq!(
            campo_del_error(Preferencias::validar(&c, Rol::Miembro)).as_deref(),
            Some("resumen_hora")
        );
    }

    #[test]
    fn hora_sin_dos_digitos_o_con_signo_es_error() {
        // "+7:30" tiene cinco caracteres, como "07:30": el signo no debe colarse.
        for texto in ["7:30", "+7:30"] {
            let mut c = cuerpo();
            c["resumen_hora"] = json!(texto);
            assert_eq!(
                campo_del_error(Preferencias::validar(&c, Rol::Miembro)).as_deref(),
                Some("resumen_hora"),
                "{texto}"
            );
            let guardada = json!({
                "resumen_activo": true, "resumen_hora": texto, "previo_activo": false,
                "previo_minutos": 15, "asignacion_activo": true, "semanal_equipo_activo": false
            });
            assert!(
                serde_json::from_value::<Preferencias>(guardada).is_err(),
                "{texto}"
            );
        }
    }

    #[test]
    fn minutos_del_previo_fuera_de_lista() {
        let mut c = cuerpo();
        c["previo_minutos"] = json!(10);
        assert_eq!(
            campo_del_error(Preferencias::validar(&c, Rol::Miembro)).as_deref(),
            Some("previo_minutos")
        );
        for m in MINUTOS_PREVIO {
            c["previo_minutos"] = json!(m);
            assert!(Preferencias::validar(&c, Rol::Miembro).is_ok());
        }
    }

    #[test]
    fn miembro_no_activa_semanal() {
        let mut c = cuerpo();
        c["semanal_equipo_activo"] = json!(true);
        match Preferencias::validar(&c, Rol::Miembro) {
            Err(ErrorApi::Validacion { mensaje, campo }) => {
                assert_eq!(
                    mensaje,
                    "El resumen semanal es solo para jefes y administración"
                );
                assert_eq!(campo.as_deref(), Some("semanal_equipo_activo"));
            }
            otro => panic!("se esperaba error de validación, llegó {otro:?}"),
        }
        assert!(Preferencias::validar(&c, Rol::Jefe).is_ok());
        assert!(Preferencias::validar(&c, Rol::Admin).is_ok());
    }

    #[test]
    fn segun_el_rol_un_miembro_no_tiene_semanal() {
        let guardadas = Preferencias {
            semanal_equipo_activo: true,
            ..Preferencias::por_defecto(Rol::Jefe)
        };
        let miembro = guardadas.clone().segun_el_rol(Rol::Miembro);
        assert!(!miembro.semanal_equipo_activo);
        // Lo demás no cambia.
        assert_eq!(
            miembro,
            Preferencias {
                semanal_equipo_activo: false,
                ..guardadas.clone()
            }
        );
        assert_eq!(guardadas.clone().segun_el_rol(Rol::Jefe), guardadas);
        assert_eq!(guardadas.clone().segun_el_rol(Rol::Admin), guardadas);
    }

    #[test]
    fn la_hora_viaja_como_hhmm() {
        let p = Preferencias::validar(&cuerpo(), Rol::Miembro).expect("cuerpo válido");
        let texto = serde_json::to_value(&p).expect("serializa");
        assert_eq!(texto["resumen_hora"], json!("07:30"));
        let vuelta: Preferencias = serde_json::from_value(texto).expect("deserializa");
        assert_eq!(vuelta, p);
    }

    fn con_push(resumen: bool, asignacion: bool, previo: bool, semanal: bool) -> Value {
        let mut c = cuerpo();
        c["resumen_push"] = json!(resumen);
        c["asignacion_push"] = json!(asignacion);
        c["previo_push"] = json!(previo);
        c["semanal_push"] = json!(semanal);
        c
    }

    #[test]
    fn desde_correo_copia_los_cuatro_valores() {
        let p = Preferencias {
            resumen_activo: true,
            previo_activo: true,
            asignacion_activo: false,
            semanal_equipo_activo: false,
            ..Preferencias::por_defecto(Rol::Jefe)
        };
        let n = Notificaciones::desde_correo(&p);
        assert_eq!(
            n,
            Notificaciones {
                resumen: Some(true),
                asignacion: Some(false),
                previo: Some(true),
                semanal: Some(false),
            }
        );
        assert!(n.inicializadas());
        let al_reves = Preferencias {
            resumen_activo: false,
            previo_activo: false,
            asignacion_activo: true,
            semanal_equipo_activo: true,
            ..p
        };
        assert_eq!(
            Notificaciones::desde_correo(&al_reves),
            Notificaciones {
                resumen: Some(false),
                asignacion: Some(true),
                previo: Some(false),
                semanal: Some(true),
            }
        );
    }

    #[test]
    fn sin_inicializar_hasta_tener_los_cuatro() {
        // Quien nunca se suscribió ni eligió: los cuatro en NULL, que se toman como apagados.
        let n = Preferencias::por_defecto(Rol::Jefe).notificaciones;
        assert_eq!(n, Notificaciones::default());
        assert!(!n.inicializadas());
        let casi = Notificaciones {
            semanal: None,
            ..Notificaciones::desde_correo(&Preferencias::por_defecto(Rol::Jefe))
        };
        assert!(!casi.inicializadas());
    }

    #[test]
    fn validar_lee_los_cuatro_push() {
        let p = Preferencias::validar(&con_push(true, false, true, false), Rol::Miembro)
            .expect("cuerpo válido");
        assert_eq!(
            p.notificaciones,
            Notificaciones {
                resumen: Some(true),
                asignacion: Some(false),
                previo: Some(true),
                semanal: Some(false),
            }
        );
        // Guardar con los cuatro deja los interruptores inicializados, haya o no suscripción.
        assert!(p.notificaciones.inicializadas());
        // Los valores de correo no cambian por los de notificación.
        assert_eq!(
            Preferencias {
                notificaciones: Notificaciones::default(),
                ..p
            },
            Preferencias::validar(&cuerpo(), Rol::Miembro).expect("cuerpo válido")
        );
    }

    #[test]
    fn validar_sin_push_los_deja_sin_tocar() {
        // El cuerpo de la fase 4 (seis campos) sigue valiendo: no trae interruptores de
        // notificación y guardar no los cambia.
        let p = Preferencias::validar(&cuerpo(), Rol::Jefe).expect("cuerpo válido");
        assert_eq!(p.notificaciones, Notificaciones::default());
    }

    #[test]
    fn validar_push_exige_los_cuatro_y_booleanos() {
        for campo in CAMPOS_PUSH {
            let mut c = con_push(true, true, true, false);
            c.as_object_mut().expect("objeto").remove(campo);
            assert_eq!(
                campo_del_error(Preferencias::validar(&c, Rol::Jefe)).as_deref(),
                Some(campo),
                "falta {campo}"
            );
            for malo in [json!("si"), json!(1), Value::Null] {
                let mut c = con_push(true, true, true, false);
                c[campo] = malo.clone();
                assert_eq!(
                    campo_del_error(Preferencias::validar(&c, Rol::Jefe)).as_deref(),
                    Some(campo),
                    "{campo} = {malo}"
                );
            }
        }
    }

    #[test]
    fn miembro_no_activa_semanal_push() {
        let c = con_push(true, true, true, true);
        match Preferencias::validar(&c, Rol::Miembro) {
            Err(ErrorApi::Validacion { mensaje, campo }) => {
                assert_eq!(
                    mensaje,
                    "El resumen semanal es solo para jefes y administración"
                );
                assert_eq!(campo.as_deref(), Some("semanal_push"));
            }
            otro => panic!("se esperaba error de validación, llegó {otro:?}"),
        }
        let e = Preferencias::validar(&c, Rol::Miembro).expect_err("422");
        assert_eq!(e.estado(), 422);
        for rol in [Rol::Jefe, Rol::Admin] {
            let p = Preferencias::validar(&c, rol).expect("jefe y admin sí");
            assert_eq!(p.notificaciones.semanal, Some(true));
        }
    }

    #[test]
    fn segun_el_rol_un_miembro_no_tiene_semanal_push() {
        let guardadas = Preferencias {
            notificaciones: Notificaciones {
                resumen: Some(true),
                asignacion: None,
                previo: Some(false),
                semanal: Some(true),
            },
            ..Preferencias::por_defecto(Rol::Jefe)
        };
        let miembro = guardadas.clone().segun_el_rol(Rol::Miembro);
        assert_eq!(
            miembro.notificaciones,
            Notificaciones {
                semanal: Some(false),
                ..guardadas.notificaciones
            }
        );
        assert_eq!(guardadas.clone().segun_el_rol(Rol::Jefe), guardadas);
        // Sin inicializar sigue sin inicializar.
        let nada = Preferencias::por_defecto(Rol::Jefe).segun_el_rol(Rol::Miembro);
        assert_eq!(nada.notificaciones, Notificaciones::default());
    }

    #[test]
    fn por_notificacion_toma_los_interruptores_push_y_none_es_apagado() {
        let guardadas = Preferencias {
            resumen_activo: false,
            resumen_hora: hora(6, 45),
            previo_activo: true,
            previo_minutos: 30,
            asignacion_activo: true,
            semanal_equipo_activo: false,
            notificaciones: Notificaciones {
                resumen: Some(true),
                asignacion: None,
                previo: Some(false),
                semanal: Some(true),
            },
        };
        let push = guardadas.por_notificacion();
        assert!(push.resumen_activo);
        assert!(!push.asignacion_activo, "None se toma como apagado");
        assert!(!push.previo_activo);
        assert!(push.semanal_equipo_activo);
        // La hora del resumen y los minutos del previo son los mismos en los dos canales.
        assert_eq!(push.resumen_hora, hora(6, 45));
        assert_eq!(push.previo_minutos, 30);
        assert_eq!(push.notificaciones, guardadas.notificaciones);
        let nada = Preferencias::por_defecto(Rol::Jefe).por_notificacion();
        assert!(
            !nada.resumen_activo
                && !nada.asignacion_activo
                && !nada.previo_activo
                && !nada.semanal_equipo_activo
        );
    }

    #[test]
    fn campos_cambiados_incluye_los_push_junto_a_su_correo() {
        let antes = Preferencias {
            notificaciones: Notificaciones {
                resumen: Some(true),
                asignacion: Some(false),
                previo: None,
                semanal: Some(true),
            },
            ..Preferencias::por_defecto(Rol::Jefe)
        };
        // Solo cambian las notificaciones: un PUT así deja su entrada en la bitácora.
        let despues = Preferencias {
            notificaciones: Notificaciones {
                resumen: Some(false),
                asignacion: Some(true),
                previo: Some(true),
                semanal: Some(false),
            },
            ..antes.clone()
        };
        assert_eq!(
            despues.campos_cambiados(&antes),
            [
                "resumen_push",
                "previo_push",
                "asignacion_push",
                "semanal_push"
            ]
        );
        // Con el correo: cada `*_push` va justo después de su `*_activo`.
        let con_correo = Preferencias {
            resumen_activo: false,
            notificaciones: Notificaciones {
                resumen: Some(false),
                ..antes.notificaciones
            },
            ..antes.clone()
        };
        assert_eq!(
            con_correo.campos_cambiados(&antes),
            ["resumen_activo", "resumen_push"]
        );
        // Sin inicializar se ve apagado: guardarlo apagado no es un cambio.
        let apagado = Preferencias {
            notificaciones: Notificaciones {
                previo: Some(false),
                ..antes.notificaciones
            },
            ..antes.clone()
        };
        assert!(apagado.campos_cambiados(&antes).is_empty());
    }

    #[test]
    fn completar_notificaciones_toma_las_guardadas_si_no_vienen() {
        let guardadas = Preferencias {
            notificaciones: Notificaciones {
                resumen: Some(true),
                asignacion: Some(false),
                previo: Some(true),
                semanal: None,
            },
            ..Preferencias::por_defecto(Rol::Jefe)
        };
        // Un PUT sin los `*_push`: se ven los guardados, no apagados.
        let sin_push = Preferencias::validar(&cuerpo(), Rol::Jefe).expect("cuerpo válido");
        let completas = sin_push.clone().completar_notificaciones(&guardadas);
        assert_eq!(completas.notificaciones, guardadas.notificaciones);
        assert_eq!(
            Preferencias {
                notificaciones: Notificaciones::default(),
                ..completas.clone()
            },
            sin_push
        );
        assert!(
            !completas
                .campos_cambiados(&guardadas)
                .iter()
                .any(|c| c.ends_with("_push"))
        );
        // Si vienen, mandan los que vienen.
        let con_push = Preferencias::validar(&con_push(false, true, false, false), Rol::Jefe)
            .expect("cuerpo válido");
        assert_eq!(
            con_push
                .clone()
                .completar_notificaciones(&guardadas)
                .notificaciones,
            con_push.notificaciones
        );
    }

    #[test]
    fn el_json_de_la_fase_4_no_cambia() {
        // El `Serialize` de `Preferencias` no lleva los interruptores de notificación: los agrega
        // la ruta (`rutas::avisos`), como `false` mientras estén en `NULL`.
        let p = Preferencias::validar(&con_push(true, true, true, false), Rol::Jefe)
            .expect("cuerpo válido");
        let texto = serde_json::to_value(&p).expect("serializa");
        let mut claves: Vec<&str> = texto
            .as_object()
            .expect("objeto")
            .keys()
            .map(String::as_str)
            .collect();
        claves.sort_unstable();
        assert_eq!(
            claves,
            [
                "asignacion_activo",
                "previo_activo",
                "previo_minutos",
                "resumen_activo",
                "resumen_hora",
                "semanal_equipo_activo",
            ]
        );
    }

    #[test]
    fn falta_un_campo_es_error_con_su_nombre() {
        for campo in [
            "resumen_activo",
            "resumen_hora",
            "previo_activo",
            "previo_minutos",
            "asignacion_activo",
            "semanal_equipo_activo",
        ] {
            let mut c = cuerpo();
            c.as_object_mut().expect("objeto").remove(campo);
            assert_eq!(
                campo_del_error(Preferencias::validar(&c, Rol::Jefe)).as_deref(),
                Some(campo)
            );
        }
    }
}
