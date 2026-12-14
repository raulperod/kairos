//! Bloqueo de la cuenta tras varios intentos fallidos.
//!
//! El conteo es atómico en D1 (`datos::usuarios::reservar_intento`): cada intento se
//! reserva en una sola sentencia antes de verificar nada. Aquí quedan los valores fijados y
//! cómo se deshace una reserva (solo en el inicio de sesión con la contraseña correcta y sin
//! código: `datos::usuarios::devolver_intento`).

use crate::reloj::instante_iso;

/// Intentos fallidos seguidos que provocan el bloqueo.
pub const MAX_INTENTOS: i64 = 5;
/// Duración del bloqueo, en minutos.
pub const MINUTOS_BLOQUEO: i64 = 15;

/// `bloqueado_hasta` de un bloqueo que empieza en `ahora_ms`: 15 minutos después.
pub fn vence_bloqueo(ahora_ms: i64) -> String {
    instante_iso(ahora_ms.saturating_add(MINUTOS_BLOQUEO * 60 * 1000))
}

/// `(intentos_fallidos, bloqueado_hasta)` que había antes de una reserva que dejó la fila con
/// `intentos` y `bloqueado_hasta`: si esa reserva bloqueó (contador en 0), los
/// `MAX_INTENTOS − 1` de antes y sin bloqueo; si no, uno menos y el mismo `bloqueado_hasta`.
pub fn antes_de_la_reserva(intentos: i64, bloqueado_hasta: Option<&str>) -> (i64, Option<String>) {
    if intentos == 0 {
        (MAX_INTENTOS - 1, None)
    } else {
        (intentos - 1, bloqueado_hasta.map(str::to_string))
    }
}

#[cfg(test)]
mod pruebas {
    use super::*;

    /// 2026-11-11T02:00:00Z
    const T: i64 = 1_794_362_400_000;

    #[test]
    fn el_bloqueo_vence_a_los_15_minutos() {
        assert_eq!(vence_bloqueo(T), "2026-11-11T02:15:00Z");
        assert_eq!(vence_bloqueo(T + 999), "2026-11-11T02:15:00Z");
    }

    #[test]
    fn devolver_un_intento_que_no_bloqueo_resta_uno_y_conserva_el_bloqueo_viejo() {
        assert_eq!(antes_de_la_reserva(3, None), (2, None));
        assert_eq!(antes_de_la_reserva(1, None), (0, None));
        // Un bloqueo ya vencido que quedó en la fila se deja como estaba.
        let vencido = "2026-11-01T00:00:00Z";
        assert_eq!(
            antes_de_la_reserva(2, Some(vencido)),
            (1, Some(vencido.to_string()))
        );
    }

    #[test]
    fn devolver_el_intento_que_bloqueo_quita_el_bloqueo() {
        let vence = vence_bloqueo(T);
        assert_eq!(
            antes_de_la_reserva(0, Some(&vence)),
            (MAX_INTENTOS - 1, None)
        );
    }

    #[test]
    fn un_ahora_absurdo_no_causa_panico() {
        assert!(!vence_bloqueo(i64::MAX).is_empty());
    }
}
