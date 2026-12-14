//! Categorías de un equipo: validación de la entrada de sus rutas (puro, probado en nativo).

use crate::entrada::{
    objeto, sin_control, solo_campos, texto_opcional, texto_requerido, validacion,
};
use crate::error::{ErrorApi, Resultado};
use serde_json::Value;

/// Colores admitidos (nombres de la paleta de la interfaz).
pub const COLORES: [&str; 8] = [
    "azul", "verde", "ocre", "ladrillo", "ciruela", "petroleo", "rosa", "grafito",
];
/// Longitud máxima del nombre de una categoría, en caracteres.
pub const NOMBRE_MAXIMO: usize = 40;
/// Categorías que puede tener un equipo.
pub const CATEGORIAS_MAXIMAS_POR_EQUIPO: usize = 30;

/// Datos de una categoría nueva (`POST /api/categorias`), ya validados.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NuevaCategoria {
    pub nombre: String,
    pub color: String,
    pub equipo_id: Option<i64>,
}

/// Cambios pedidos en una categoría: `None` = el campo no vino.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EdicionCategoria {
    pub nombre: Option<String>,
    pub color: Option<String>,
}

/// Nombre recortado; vacío, de más de 40 caracteres o con caracteres de control es
/// `validacion` en `nombre`.
fn nombre_valido(valor: &str) -> Resultado<String> {
    let nombre = valor.trim();
    if nombre.is_empty() {
        Err(validacion("El nombre es obligatorio", "nombre"))
    } else if !sin_control(nombre) {
        Err(validacion(
            "El nombre no puede tener saltos de línea ni caracteres de control",
            "nombre",
        ))
    } else if nombre.chars().count() > NOMBRE_MAXIMO {
        Err(validacion(
            "El nombre no puede tener más de 40 caracteres",
            "nombre",
        ))
    } else {
        Ok(nombre.to_string())
    }
}

/// Color de la lista [`COLORES`]; otro texto es `validacion` en `color`.
fn color_valido(valor: &str) -> Resultado<String> {
    if COLORES.contains(&valor) {
        Ok(valor.to_string())
    } else {
        Err(validacion("El color no es válido", "color"))
    }
}

/// Equipo del cuerpo: ausente o `null` es sin equipo; otro valor debe ser un entero positivo.
fn equipo_del_cuerpo(valor: Option<&Value>) -> Resultado<Option<i64>> {
    match valor {
        None | Some(Value::Null) => Ok(None),
        Some(v) => match v.as_i64() {
            Some(id) if id > 0 => Ok(Some(id)),
            _ => Err(validacion("El equipo no es válido", "equipo_id")),
        },
    }
}

/// `{nombre, color, equipo_id?}`.
pub fn nueva_categoria(cuerpo: &Value) -> Resultado<NuevaCategoria> {
    let campos = objeto(cuerpo)?;
    solo_campos(campos, &["nombre", "color", "equipo_id"])?;
    let nombre = nombre_valido(texto_requerido(cuerpo, "nombre")?)?;
    let color = color_valido(texto_requerido(cuerpo, "color")?)?;
    let equipo_id = equipo_del_cuerpo(campos.get("equipo_id"))?;
    Ok(NuevaCategoria {
        nombre,
        color,
        equipo_id,
    })
}

/// `{nombre?, color?}`; vacío -> 422.
pub fn edicion_categoria(cuerpo: &Value) -> Resultado<EdicionCategoria> {
    let campos = objeto(cuerpo)?;
    solo_campos(campos, &["nombre", "color"])?;
    let nombre = texto_opcional(cuerpo, "nombre")?
        .map(nombre_valido)
        .transpose()?;
    let color = texto_opcional(cuerpo, "color")?
        .map(color_valido)
        .transpose()?;
    if nombre.is_none() && color.is_none() {
        return Err(ErrorApi::Validacion {
            mensaje: "Indica al menos un cambio".to_string(),
            campo: None,
        });
    }
    Ok(EdicionCategoria { nombre, color })
}

/// 422 en `nombre` si ya existe en el equipo (sin distinguir mayúsculas, `to_lowercase`).
pub fn nombre_libre(nombre: &str, existentes: &[&str]) -> Resultado<()> {
    let buscado = nombre.to_lowercase();
    if existentes.iter().any(|e| e.to_lowercase() == buscado) {
        Err(validacion(
            "Ya existe una categoría con ese nombre",
            "nombre",
        ))
    } else {
        Ok(())
    }
}

/// 422 en `nombre` si el equipo ya tiene 30.
pub fn hay_cupo(cuantas: usize) -> Resultado<()> {
    if cuantas >= CATEGORIAS_MAXIMAS_POR_EQUIPO {
        Err(validacion("El equipo ya tiene 30 categorías", "nombre"))
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::error::ErrorApi;
    use serde_json::json;

    fn campo_de<T: std::fmt::Debug>(r: Resultado<T>) -> Option<String> {
        match r {
            Err(ErrorApi::Validacion { campo, .. }) => campo,
            otro => panic!("se esperaba validación: {otro:?}"),
        }
    }

    #[test]
    fn cuerpo_valido_con_y_sin_equipo() {
        let n = nueva_categoria(&json!({"nombre": "Finanzas", "color": "azul"})).unwrap();
        assert_eq!(
            n,
            NuevaCategoria {
                nombre: "Finanzas".into(),
                color: "azul".into(),
                equipo_id: None
            }
        );
        let n = nueva_categoria(&json!({"nombre": "Finanzas", "color": "grafito", "equipo_id": 3}))
            .unwrap();
        assert_eq!(n.equipo_id, Some(3));
    }

    #[test]
    fn todos_los_colores_de_la_lista_pasan() {
        for color in COLORES {
            assert!(nueva_categoria(&json!({"nombre": "A", "color": color})).is_ok());
        }
    }

    #[test]
    fn color_fuera_de_la_lista_es_422_en_color() {
        for color in ["rojo", "", "Azul", "azul "] {
            assert_eq!(
                campo_de(nueva_categoria(&json!({"nombre": "A", "color": color}))),
                Some("color".to_string()),
                "{color:?}"
            );
        }
        assert_eq!(
            campo_de(edicion_categoria(&json!({"color": "rojo"}))),
            Some("color".to_string())
        );
    }

    #[test]
    fn nombre_vacio_o_de_41_es_422() {
        for nombre in ["".to_string(), "   ".to_string(), "a".repeat(41)] {
            assert_eq!(
                campo_de(nueva_categoria(&json!({"nombre": nombre, "color": "azul"}))),
                Some("nombre".to_string()),
                "{nombre:?}"
            );
        }
        // 40 caracteres pasan, contados como caracteres y no como bytes.
        for nombre in ["a".repeat(40), "ñ".repeat(40)] {
            assert!(nueva_categoria(&json!({"nombre": nombre, "color": "azul"})).is_ok());
        }
        assert_eq!(
            campo_de(edicion_categoria(&json!({"nombre": "a".repeat(41)}))),
            Some("nombre".to_string())
        );
    }

    #[test]
    fn nombre_con_caracteres_de_control_es_422() {
        assert_eq!(
            campo_de(nueva_categoria(&json!({"nombre": "A\nB", "color": "azul"}))),
            Some("nombre".to_string())
        );
    }

    #[test]
    fn nombre_se_recorta() {
        let n = nueva_categoria(&json!({"nombre": "  Finanzas  ", "color": "azul"})).unwrap();
        assert_eq!(n.nombre, "Finanzas");
        let e = edicion_categoria(&json!({"nombre": " Obras "})).unwrap();
        assert_eq!(e.nombre.as_deref(), Some("Obras"));
    }

    #[test]
    fn equipo_id_debe_ser_entero_positivo() {
        for valor in [json!(0), json!(-1), json!("3"), json!(1.5), json!(true)] {
            assert_eq!(
                campo_de(nueva_categoria(
                    &json!({"nombre": "A", "color": "azul", "equipo_id": valor})
                )),
                Some("equipo_id".to_string()),
                "{valor}"
            );
        }
        // `null` explícito equivale a no indicar equipo.
        let n =
            nueva_categoria(&json!({"nombre": "A", "color": "azul", "equipo_id": null})).unwrap();
        assert_eq!(n.equipo_id, None);
    }

    #[test]
    fn campos_obligatorios_y_desconocidos() {
        assert_eq!(
            campo_de(nueva_categoria(&json!({"color": "azul"}))),
            Some("nombre".to_string())
        );
        assert_eq!(
            campo_de(nueva_categoria(&json!({"nombre": "A"}))),
            Some("color".to_string())
        );
        assert_eq!(
            campo_de(nueva_categoria(
                &json!({"nombre": "A", "color": "azul", "id": 1})
            )),
            Some("id".to_string())
        );
        assert_eq!(
            campo_de(edicion_categoria(&json!({"nombre": "A", "equipo_id": 2}))),
            Some("equipo_id".to_string())
        );
    }

    #[test]
    fn edicion_parcial() {
        let e = edicion_categoria(&json!({"color": "rosa"})).unwrap();
        assert_eq!(
            e,
            EdicionCategoria {
                nombre: None,
                color: Some("rosa".into())
            }
        );
        let e = edicion_categoria(&json!({"nombre": "Obras", "color": null})).unwrap();
        assert_eq!(e.nombre.as_deref(), Some("Obras"));
        assert_eq!(e.color, None);
    }

    #[test]
    fn edicion_vacia_es_422() {
        assert!(edicion_categoria(&json!({})).is_err());
        assert!(edicion_categoria(&json!({"nombre": null})).is_err());
    }

    #[test]
    fn nombre_repetido_con_otra_capitalizacion_es_422() {
        assert_eq!(
            campo_de(nombre_libre("Finanzas", &["FINANZAS"])),
            Some("nombre".to_string())
        );
        assert_eq!(
            campo_de(nombre_libre("Mañana", &["MAÑANA"])),
            Some("nombre".to_string())
        );
        assert_eq!(nombre_libre("Obras", &["Finanzas", "Mañana"]), Ok(()));
        assert_eq!(nombre_libre("Obras", &[]), Ok(()));
    }

    #[test]
    fn cupo_30_lleno_es_422() {
        assert_eq!(hay_cupo(0), Ok(()));
        assert_eq!(hay_cupo(29), Ok(()));
        assert_eq!(campo_de(hay_cupo(30)), Some("nombre".to_string()));
        assert_eq!(campo_de(hay_cupo(31)), Some("nombre".to_string()));
    }
}
