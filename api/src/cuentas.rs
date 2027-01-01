//! Equipos y cuentas: validación de la entrada de las rutas de administración y forma de
//! sus respuestas (puro, probado en nativo). Lo usan las rutas y el binario `crear-admin`.

pub use crate::entrada::sin_control;
use crate::entrada::{objeto, solo_campos, texto_requerido, validacion};
use crate::error::{ErrorApi, Resultado};
use crate::permisos::Rol;
use crate::reloj::instante_iso;
use serde::Deserialize;
use serde_json::{Map, Value, json};

/// Longitud máxima de un nombre (equipo o persona), en caracteres.
pub const NOMBRE_MAXIMO: usize = 120;
/// Longitud máxima de un correo, en caracteres.
pub const CORREO_MAXIMO: usize = 254;

/// Datos de una cuenta nueva (`POST /api/usuarios`), ya validados.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NuevoUsuario {
    pub nombre: String,
    pub correo: String,
    pub rol: Rol,
    pub equipo_id: Option<i64>,
}

/// Cambios pedidos en `PATCH /api/usuarios/:id`: `None` = el campo no vino.
/// En `equipo_id`, `Some(None)` es un `null` explícito (quitar el equipo).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CambiosUsuario {
    pub nombre: Option<String>,
    pub rol: Option<Rol>,
    pub equipo_id: Option<Option<i64>>,
    pub activo: Option<bool>,
}

/// Lo que importa de una cuenta para validar un cambio.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EstadoCuenta {
    pub nombre: String,
    pub rol: Rol,
    pub equipo_id: Option<i64>,
    pub activo: bool,
}

/// Qué restablece `POST /api/usuarios/:id/restablecer`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Restablecer {
    Contrasena,
    Totp,
}

/// Fila de `usuarios` tal como la ve el administrador: sin hash, secreto ni contador.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Cuenta {
    pub id: i64,
    pub equipo_id: Option<i64>,
    pub nombre: String,
    pub correo: String,
    pub rol: String,
    pub debe_cambiar_contrasena: i64,
    pub totp_activo: i64,
    pub bloqueado_hasta: Option<String>,
    pub activo: i64,
    pub creado_en: String,
}

/// Nombre recortado; vacío o de más de 120 caracteres es `validacion` en `nombre`.
pub fn nombre(valor: &str) -> Resultado<String> {
    let recortado = valor.trim();
    if recortado.is_empty() {
        Err(validacion("El nombre es obligatorio", "nombre"))
    } else if !sin_control(recortado) {
        Err(validacion(
            "El nombre no puede tener saltos de línea ni caracteres de control",
            "nombre",
        ))
    } else if recortado.chars().count() > NOMBRE_MAXIMO {
        Err(validacion(
            "El nombre no puede tener más de 120 caracteres",
            "nombre",
        ))
    } else {
        Ok(recortado.to_string())
    }
}

/// Un administrador no restablece SU PROPIA contraseña por la ruta de administración (para
/// eso está `POST /api/yo/contrasena`, que pide la actual); su propio TOTP sí.
pub fn restablecer_permitido(actor_id: i64, objetivo_id: i64, que: Restablecer) -> Resultado<()> {
    if actor_id == objetivo_id && que == Restablecer::Contrasena {
        return Err(validacion(
            "Para cambiar tu propia contraseña usa Mi cuenta",
            "que",
        ));
    }
    Ok(())
}

/// Correo recortado y en minúsculas: una sola `@` con texto a ambos lados, sin espacios ni
/// caracteres de control y de 254 caracteres como mucho. Si no, `validacion` en `correo`.
pub fn correo(valor: &str) -> Resultado<String> {
    let correo = valor.trim().to_lowercase();
    if correo.is_empty() {
        return Err(validacion("El correo es obligatorio", "correo"));
    }
    let partes_validas = matches!(
        correo.split_once('@'),
        Some((local, dominio)) if !local.is_empty() && !dominio.is_empty() && !dominio.contains('@')
    );
    let caracteres_validos = !correo.chars().any(|c| c.is_whitespace() || c.is_control());
    if partes_validas && caracteres_validos && correo.chars().count() <= CORREO_MAXIMO {
        Ok(correo)
    } else {
        Err(validacion("El correo no es válido", "correo"))
    }
}

/// Rol desde su texto exacto; otro es `validacion` en `rol`.
pub fn rol(valor: &str) -> Resultado<Rol> {
    Rol::desde_texto(valor).ok_or_else(|| validacion("El rol no es válido", "rol"))
}

/// `jefe` y `miembro` necesitan equipo; `admin` puede no tenerlo.
pub fn regla_equipo(rol: Rol, equipo_id: Option<i64>) -> Resultado<()> {
    if rol != Rol::Admin && equipo_id.is_none() {
        return Err(validacion(
            "El equipo es obligatorio para este rol",
            "equipo_id",
        ));
    }
    Ok(())
}

/// Cuerpo de `POST /api/equipos` y `PATCH /api/equipos/:id`: `{nombre}`.
pub fn nombre_de_equipo(cuerpo: &Value) -> Resultado<String> {
    solo_campos(objeto(cuerpo)?, &["nombre"])?;
    nombre(texto_requerido(cuerpo, "nombre")?)
}

/// Cuerpo de `POST /api/usuarios`: `{nombre, correo, rol, equipo_id?}`.
pub fn nuevo_usuario(cuerpo: &Value) -> Resultado<NuevoUsuario> {
    let campos = objeto(cuerpo)?;
    solo_campos(campos, &["nombre", "correo", "rol", "equipo_id"])?;
    let nombre = nombre(texto_requerido(cuerpo, "nombre")?)?;
    let correo = correo(texto_requerido(cuerpo, "correo")?)?;
    let rol = rol(texto_requerido(cuerpo, "rol")?)?;
    let equipo_id = match campos.get("equipo_id") {
        None => None,
        Some(valor) => equipo_id(valor)?,
    };
    regla_equipo(rol, equipo_id)?;
    Ok(NuevoUsuario {
        nombre,
        correo,
        rol,
        equipo_id,
    })
}

/// Cuerpo de `PATCH /api/usuarios/:id`: `{nombre?, rol?, equipo_id?, activo?}`.
/// El correo no se puede cambiar: si viene, `validacion` en `correo`.
pub fn cambios_usuario(cuerpo: &Value) -> Resultado<CambiosUsuario> {
    let campos = objeto(cuerpo)?;
    if campos.contains_key("correo") {
        return Err(validacion("El correo no se puede cambiar", "correo"));
    }
    solo_campos(campos, &["nombre", "rol", "equipo_id", "activo"])?;
    let nombre = match campos.get("nombre") {
        None => None,
        Some(_) => Some(nombre(texto_requerido(cuerpo, "nombre")?)?),
    };
    let rol = match campos.get("rol") {
        None => None,
        Some(_) => Some(rol(texto_requerido(cuerpo, "rol")?)?),
    };
    let equipo_id = campos.get("equipo_id").map(equipo_id).transpose()?;
    let activo = match campos.get("activo") {
        None => None,
        Some(Value::Bool(activo)) => Some(*activo),
        Some(_) => return Err(validacion("Indica verdadero o falso", "activo")),
    };
    Ok(CambiosUsuario {
        nombre,
        rol,
        equipo_id,
        activo,
    })
}

/// Estado final de la cuenta `objetivo_id` tras aplicar `cambios` sobre lo `guardado`.
///
/// Un administrador no puede desactivarse ni quitarse el rol a sí mismo, y la regla del
/// equipo se evalúa sobre el resultado final.
pub fn aplicar_cambios(
    actor_id: i64,
    objetivo_id: i64,
    guardado: &EstadoCuenta,
    cambios: &CambiosUsuario,
) -> Resultado<EstadoCuenta> {
    let final_ = EstadoCuenta {
        nombre: cambios
            .nombre
            .clone()
            .unwrap_or_else(|| guardado.nombre.clone()),
        rol: cambios.rol.unwrap_or(guardado.rol),
        equipo_id: cambios.equipo_id.unwrap_or(guardado.equipo_id),
        activo: cambios.activo.unwrap_or(guardado.activo),
    };
    if actor_id == objetivo_id {
        if !final_.activo {
            return Err(validacion(
                "No puedes desactivar tu propia cuenta",
                "activo",
            ));
        }
        if final_.rol != Rol::Admin {
            return Err(validacion(
                "No puedes quitarte el rol de administrador",
                "rol",
            ));
        }
    }
    regla_equipo(final_.rol, final_.equipo_id)?;
    Ok(final_)
}

/// Error cuando el cambio dejaría el sistema sin ningún administrador activo.
pub fn sin_administradores(cambios: &CambiosUsuario) -> ErrorApi {
    let campo = if cambios.activo == Some(false) {
        "activo"
    } else {
        "rol"
    };
    validacion("Debe quedar al menos un administrador activo", campo)
}

/// `detalle` de `usuario.editar`: solo los campos cuyo valor cambió, con su valor nuevo.
pub fn detalle_edicion(guardado: &EstadoCuenta, final_: &EstadoCuenta) -> Value {
    let mut detalle = Map::new();
    if final_.nombre != guardado.nombre {
        detalle.insert("nombre".to_string(), json!(final_.nombre));
    }
    if final_.rol != guardado.rol {
        detalle.insert("rol".to_string(), json!(final_.rol.como_texto()));
    }
    if final_.equipo_id != guardado.equipo_id {
        detalle.insert("equipo_id".to_string(), json!(final_.equipo_id));
    }
    if final_.activo != guardado.activo {
        detalle.insert("activo".to_string(), json!(final_.activo));
    }
    Value::Object(detalle)
}

/// Cuerpo de `POST /api/usuarios/:id/restablecer`: `{que: "contrasena" | "totp"}`. Admite además
/// `contrasena` y `codigo`, que la ruta exige solo para quitar el TOTP propio.
pub fn que_restablecer(cuerpo: &Value) -> Resultado<Restablecer> {
    solo_campos(objeto(cuerpo)?, &["que", "contrasena", "codigo"])?;
    match cuerpo.get("que").and_then(Value::as_str) {
        Some("contrasena") => Ok(Restablecer::Contrasena),
        Some("totp") => Ok(Restablecer::Totp),
        _ => Err(validacion(
            "Indica qué restablecer: contrasena o totp",
            "que",
        )),
    }
}

/// `true` si `bloqueado_hasta` es un bloqueo vigente en `ahora_ms`.
pub fn bloqueado_ahora(bloqueado_hasta: Option<&str>, ahora_ms: i64) -> bool {
    // Mismo criterio que `datos::usuarios::reservar_intento`: `bloqueado_hasta <= ahora`
    // ya no bloquea. Los instantes tienen formato fijo: el orden del texto es el del tiempo.
    bloqueado_hasta.is_some_and(|hasta| hasta > instante_iso(ahora_ms).as_str())
}

impl Cuenta {
    fn rol(&self) -> Resultado<Rol> {
        Rol::desde_texto(&self.rol)
            .ok_or_else(|| ErrorApi::Interno(format!("rol desconocido del usuario {}", self.id)))
    }

    /// Estado para validar cambios; un rol desconocido en D1 es `Interno`.
    pub fn estado(&self) -> Resultado<EstadoCuenta> {
        Ok(EstadoCuenta {
            nombre: self.nombre.clone(),
            rol: self.rol()?,
            equipo_id: self.equipo_id,
            activo: self.activo == 1,
        })
    }

    /// JSON de la cuenta para el administrador (`bloqueado` se calcula en `ahora_ms`).
    pub fn json(&self, ahora_ms: i64) -> Resultado<Value> {
        Ok(json!({
            "id": self.id,
            "nombre": self.nombre,
            "correo": self.correo,
            "rol": self.rol()?.como_texto(),
            "equipo_id": self.equipo_id,
            "activo": self.activo == 1,
            "totp_activo": self.totp_activo == 1,
            "debe_cambiar_contrasena": self.debe_cambiar_contrasena != 0,
            "bloqueado": bloqueado_ahora(self.bloqueado_hasta.as_deref(), ahora_ms),
            "creado_en": self.creado_en,
        }))
    }
}

/// `equipo_id`: `null` (sin equipo) o un entero positivo.
fn equipo_id(valor: &Value) -> Resultado<Option<i64>> {
    if valor.is_null() {
        return Ok(None);
    }
    match valor.as_i64() {
        Some(id) if id > 0 => Ok(Some(id)),
        _ => Err(validacion("El equipo no es válido", "equipo_id")),
    }
}

#[cfg(test)]
mod pruebas;
