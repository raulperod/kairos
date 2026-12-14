//! Pruebas de la validación de los cuerpos de una ocurrencia y de una subtarea.

use super::cuerpo_ocurrencia::*;
use super::decision::Campo;
use crate::error::ErrorApi;
use chrono::NaiveDate;
use serde_json::{Value, json};

fn f(texto: &str) -> NaiveDate {
    NaiveDate::parse_from_str(texto, "%Y-%m-%d").expect("fecha de prueba inválida")
}

/// Campo (y mensaje) de un error de validación; falla si no lo es.
fn campo_de<T: std::fmt::Debug>(resultado: Result<T, ErrorApi>) -> (String, String) {
    match resultado {
        Err(ErrorApi::Validacion {
            campo: Some(campo),
            mensaje,
        }) => (campo, mensaje),
        otro => panic!("se esperaba validación con campo: {otro:?}"),
    }
}

fn pedido(cuerpo: Value) -> Result<PedidoOcurrencia, ErrorApi> {
    pedido_ocurrencia(&cuerpo)
}

#[test]
fn pedido_completar_y_reabrir() {
    assert_eq!(
        pedido(json!({ "accion": "completar", "version": 0 })),
        Ok(PedidoOcurrencia {
            accion: Accion::Completar,
            comentario: Campo::Conservar,
            version: 0
        })
    );
    assert_eq!(
        pedido(json!({ "accion": "completar", "version": 3, "comentario": "  Listo  " })),
        Ok(PedidoOcurrencia {
            accion: Accion::Completar,
            comentario: Campo::Poner("Listo".to_string()),
            version: 3
        })
    );
    assert_eq!(
        pedido(json!({ "accion": "reabrir", "version": 1, "comentario": null })),
        Ok(PedidoOcurrencia {
            accion: Accion::Reabrir,
            comentario: Campo::Conservar,
            version: 1
        })
    );
    let largo = "c".repeat(1000);
    assert_eq!(
        pedido(json!({ "accion": "completar", "version": 0, "comentario": largo }))
            .unwrap()
            .comentario
            .valor()
            .map(|c| c.chars().count()),
        Some(1000)
    );
}

#[test]
fn comentario_ausente_nulo_vacio_o_con_texto() {
    // Ausente o `null`: se conserva el de la fila; vacío o solo espacios: se borra; con texto:
    // se pone recortado. Igual al completar y al comentar (es `cambio` quien decide qué hace
    // cada acción con lo ausente).
    for accion in ["completar", "comentar"] {
        let casos = [
            (json!({ "accion": accion, "version": 1 }), Campo::Conservar),
            (
                json!({ "accion": accion, "version": 1, "comentario": null }),
                Campo::Conservar,
            ),
            (
                json!({ "accion": accion, "version": 1, "comentario": "" }),
                Campo::Borrar,
            ),
            (
                json!({ "accion": accion, "version": 1, "comentario": "  
	 " }),
                Campo::Borrar,
            ),
            (
                json!({ "accion": accion, "version": 1, "comentario": "  Nota  " }),
                Campo::Poner("Nota".to_string()),
            ),
        ];
        for (cuerpo, esperado) in casos {
            assert_eq!(
                pedido(cuerpo.clone()).map(|p| p.comentario),
                Ok(esperado),
                "{cuerpo}"
            );
        }
    }
}

#[test]
fn pedido_posponer_omitir_y_comentar() {
    assert_eq!(
        pedido(json!({
            "accion": "posponer", "version": 2,
            "fecha_nueva": "2026-11-12", "motivo": "  Falta el proveedor  ",
        })),
        Ok(PedidoOcurrencia {
            accion: Accion::Posponer {
                fecha_nueva: f("2026-11-12"),
                motivo: "Falta el proveedor".to_string(),
            },
            comentario: Campo::Conservar,
            version: 2
        })
    );
    assert_eq!(
        pedido(json!({ "accion": "omitir", "version": 0, "motivo": "Día feriado" })),
        Ok(PedidoOcurrencia {
            accion: Accion::Omitir {
                motivo: "Día feriado".to_string()
            },
            comentario: Campo::Conservar,
            version: 0
        })
    );
    assert_eq!(
        pedido(json!({ "accion": "comentar", "version": 1, "comentario": "Avance" })),
        Ok(PedidoOcurrencia {
            accion: Accion::Comentar,
            comentario: Campo::Poner("Avance".to_string()),
            version: 1
        })
    );
    // `null` equivale a que el campo no venga.
    assert_eq!(
        pedido(json!({ "accion": "comentar", "version": 1, "fecha_nueva": null, "motivo": null }))
            .map(|p| p.accion),
        Ok(Accion::Comentar)
    );
    // El motivo admite saltos de línea y tabuladores.
    let varias_lineas = "Paso 1:\n\tsin acceso";
    assert_eq!(
        pedido(json!({ "accion": "omitir", "version": 0, "motivo": varias_lineas }))
            .map(|p| p.accion),
        Ok(Accion::Omitir {
            motivo: varias_lineas.to_string()
        })
    );
}

#[test]
fn pedido_invalido_con_su_campo() {
    let casos = [
        (json!({ "accion": "borrar", "version": 0 }), "accion"),
        (json!({ "accion": 1, "version": 0 }), "accion"),
        (json!({ "version": 0 }), "accion"),
        (json!({ "accion": "completar" }), "version"),
        (json!({ "accion": "completar", "version": -1 }), "version"),
        (json!({ "accion": "completar", "version": "1" }), "version"),
        (json!({ "accion": "completar", "version": 1.5 }), "version"),
        (json!({ "accion": "completar", "version": null }), "version"),
        (
            json!({ "accion": "completar", "version": 0, "comentario": "c".repeat(1001) }),
            "comentario",
        ),
        (
            json!({ "accion": "completar", "version": 0, "comentario": 5 }),
            "comentario",
        ),
        (
            json!({ "accion": "completar", "version": 0, "otro": 1 }),
            "otro",
        ),
        // Posponer sin fecha, con una fecha mal escrita o que no existe.
        (
            json!({ "accion": "posponer", "version": 0, "motivo": "x" }),
            "fecha_nueva",
        ),
        (
            json!({ "accion": "posponer", "version": 0, "motivo": "x", "fecha_nueva": "2026-11-1" }),
            "fecha_nueva",
        ),
        (
            json!({ "accion": "posponer", "version": 0, "motivo": "x", "fecha_nueva": "2026-02-30" }),
            "fecha_nueva",
        ),
        (
            json!({ "accion": "posponer", "version": 0, "motivo": "x", "fecha_nueva": 20261112 }),
            "fecha_nueva",
        ),
        (
            json!({ "accion": "omitir", "version": 0, "motivo": 5 }),
            "motivo",
        ),
        // La fecha nueva solo va al posponer.
        (
            json!({ "accion": "omitir", "version": 0, "motivo": "x", "fecha_nueva": "2026-11-12" }),
            "fecha_nueva",
        ),
        (
            json!({ "accion": "comentar", "version": 0, "fecha_nueva": "2026-11-12" }),
            "fecha_nueva",
        ),
        (
            json!({ "accion": "comentar", "version": 0, "motivo": "x" }),
            "motivo",
        ),
        (
            json!({ "accion": "reabrir", "version": 1, "motivo": "x" }),
            "motivo",
        ),
    ];
    for (cuerpo, campo) in casos {
        assert_eq!(campo_de(pedido(cuerpo.clone())).0, campo, "{cuerpo}");
    }
    assert_eq!(
        campo_de(pedido(
            json!({ "accion": "completar", "version": 0, "comentario": "c".repeat(1001) })
        ))
        .1,
        "El comentario no puede tener más de 1000 caracteres"
    );
}

#[test]
fn motivo_con_completar_es_422() {
    assert_eq!(
        campo_de(pedido(
            json!({ "accion": "completar", "version": 0, "motivo": "x" })
        )),
        (
            "motivo".to_string(),
            "El motivo solo se indica al posponer u omitir".to_string()
        )
    );
    assert_eq!(
        campo_de(pedido(
            json!({ "accion": "completar", "version": 0, "fecha_nueva": "2026-11-12" })
        )),
        (
            "fecha_nueva".to_string(),
            "La nueva fecha solo se indica al posponer".to_string()
        )
    );
}

#[test]
fn comentario_con_posponer_omitir_o_reabrir_es_422_en_comentario() {
    let esperado = (
        "comentario".to_string(),
        "El comentario se guarda con la acción comentar".to_string(),
    );
    for cuerpo in [
        json!({
            "accion": "posponer", "version": 0, "fecha_nueva": "2026-11-12", "motivo": "x",
            "comentario": "Nota",
        }),
        json!({ "accion": "omitir", "version": 0, "motivo": "x", "comentario": "Nota" }),
        json!({ "accion": "reabrir", "version": 1, "comentario": "Nota" }),
        // Presente aunque vacío también: solo `null` equivale a que no venga.
        json!({ "accion": "reabrir", "version": 1, "comentario": "   " }),
        json!({ "accion": "omitir", "version": 0, "motivo": "x", "comentario": "" }),
    ] {
        assert_eq!(campo_de(pedido(cuerpo.clone())), esperado, "{cuerpo}");
    }
    // Con `null` sí valen.
    assert!(
        pedido(json!({ "accion": "omitir", "version": 0, "motivo": "x", "comentario": null }))
            .is_ok()
    );
}

#[test]
fn posponer_sin_motivo_o_con_espacios_es_422_en_motivo() {
    let base = json!({ "accion": "posponer", "version": 0, "fecha_nueva": "2026-11-12" });
    for cuerpo in [
        base.clone(),
        json!({ "accion": "posponer", "version": 0, "fecha_nueva": "2026-11-12", "motivo": null }),
        json!({ "accion": "posponer", "version": 0, "fecha_nueva": "2026-11-12", "motivo": "" }),
        json!({ "accion": "posponer", "version": 0, "fecha_nueva": "2026-11-12", "motivo": "  \n\t " }),
    ] {
        assert_eq!(
            campo_de(pedido(cuerpo.clone())),
            ("motivo".to_string(), "Indica el motivo".to_string()),
            "{cuerpo}"
        );
    }
    // Omitir también lo exige.
    assert_eq!(
        campo_de(pedido(
            json!({ "accion": "omitir", "version": 0, "motivo": "   " })
        )),
        ("motivo".to_string(), "Indica el motivo".to_string())
    );
}

#[test]
fn motivo_de_501_caracteres_es_422() {
    let con_motivo = |motivo: String| {
        pedido(json!({
            "accion": "posponer", "version": 0, "fecha_nueva": "2026-11-12", "motivo": motivo,
        }))
    };
    assert_eq!(
        campo_de(con_motivo("m".repeat(501))),
        (
            "motivo".to_string(),
            "El motivo no puede tener más de 500 caracteres".to_string()
        )
    );
    // 500 sí, y se cuentan caracteres (no bytes) después de recortar.
    assert!(con_motivo("ñ".repeat(500)).is_ok());
    assert!(con_motivo(format!("  {}  ", "m".repeat(500))).is_ok());
    assert_eq!(
        campo_de(pedido(
            json!({ "accion": "omitir", "version": 0, "motivo": "m".repeat(501) })
        ))
        .0,
        "motivo"
    );
    assert_eq!(MOTIVO_MAXIMO, 500);
}

#[test]
fn motivo_y_comentario_no_admiten_caracteres_de_control() {
    for malo in ["a\u{0}b", "a\u{1b}[31m", "a\u{7}b", "a\u{85}b", "a\u{7f}b"] {
        assert_eq!(
            campo_de(pedido(
                json!({ "accion": "omitir", "version": 0, "motivo": malo })
            )),
            (
                "motivo".to_string(),
                "El motivo no puede tener caracteres de control".to_string()
            ),
            "{malo:?}"
        );
        assert_eq!(
            campo_de(pedido(
                json!({ "accion": "completar", "version": 0, "comentario": malo })
            )),
            (
                "comentario".to_string(),
                "El comentario no puede tener caracteres de control".to_string()
            ),
            "{malo:?}"
        );
    }
    let varias_lineas = "Paso 1:\r\n\tabrir la bandeja\nPaso 2";
    let ocurrencia =
        pedido(json!({ "accion": "completar", "version": 0, "comentario": varias_lineas }))
            .unwrap();
    assert_eq!(
        ocurrencia.comentario,
        Campo::Poner(varias_lineas.to_string())
    );
}

#[test]
fn pedido_subtarea_valido() {
    assert_eq!(
        pedido_subtarea(&json!({ "hecha": true, "version": 3 })),
        Ok(PedidoSubtarea {
            hecha: true,
            version: 3
        })
    );
    assert_eq!(
        pedido_subtarea(&json!({ "hecha": false, "version": 0 })),
        Ok(PedidoSubtarea {
            hecha: false,
            version: 0
        })
    );
}

#[test]
fn pedido_subtarea_sin_hecha_o_con_texto_es_422() {
    let casos = [
        (json!({ "version": 1 }), "hecha"),
        (json!({ "hecha": null, "version": 1 }), "hecha"),
        (json!({ "hecha": "true", "version": 1 }), "hecha"),
        (json!({ "hecha": 1, "version": 1 }), "hecha"),
        (json!({ "hecha": true }), "version"),
        (json!({ "hecha": true, "version": -1 }), "version"),
        (json!({ "hecha": true, "version": "1" }), "version"),
        (
            json!({ "hecha": true, "version": 1, "texto": "x" }),
            "texto",
        ),
    ];
    for (cuerpo, campo) in casos {
        assert_eq!(campo_de(pedido_subtarea(&cuerpo)).0, campo, "{cuerpo}");
    }
    assert_eq!(
        campo_de(pedido_subtarea(&json!({ "hecha": "sí", "version": 1 }))).1,
        "Indica verdadero o falso"
    );
    // Un cuerpo que no es objeto es validación sin campo.
    assert_eq!(
        pedido_subtarea(&json!([1])),
        Err(ErrorApi::Validacion {
            mensaje: "El cuerpo de la petición no es JSON válido".to_string(),
            campo: None
        })
    );
}
