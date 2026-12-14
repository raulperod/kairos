// `useNotificaciones`: el estado de este equipo y las acciones que lo cambian.
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { simularApi } from "../pruebas/api";
import { olvidarPush, simularPush } from "../pruebas/notificaciones";
import { useNotificaciones } from "./useNotificaciones";

const VAPID = `BA${"A".repeat(85)}`;

afterEach(olvidarPush);

describe("useNotificaciones", () => {
  it("carga el estado y lo vuelve a leer tras activar y desactivar", async () => {
    simularApi({
      "POST /api/yo/notificaciones/suscripcion": { estado: 201, cuerpo: { equipos_con_notificaciones: 1 } },
      "POST /api/yo/notificaciones/estado": [{ estado: 200, cuerpo: { activo: true } }],
      "DELETE /api/yo/notificaciones/suscripcion": { estado: 204 },
    });
    simularPush({ permiso: "default" });
    const { result } = renderHook(() => useNotificaciones());
    expect(result.current.estado).toBe("cargando");
    await waitFor(() => expect(result.current.estado).toBe("inactivo"));

    // Devuelve las preferencias que respondió la API.
    let respuesta: unknown;
    await act(async () => {
      respuesta = await result.current.activar(VAPID);
    });
    expect(respuesta).toEqual({ equipos_con_notificaciones: 1 });
    expect(result.current.estado).toBe("activo");

    await act(() => result.current.desactivar());
    expect(result.current.estado).toBe("inactivo");
  });

  it("un error al activar sube a quien llamó y el estado se vuelve a leer", async () => {
    simularApi({});
    simularPush({ permiso: "default", respuestaPermiso: "denied" });
    const { result } = renderHook(() => useNotificaciones());
    await waitFor(() => expect(result.current.estado).toBe("inactivo"));
    await act(() => expect(result.current.activar(VAPID)).rejects.toMatchObject({ codigo: "permiso" }));
    expect(result.current.estado).toBe("bloqueado");
  });

  it("si no se puede saber el estado, queda en error", async () => {
    simularApi({ "POST /api/yo/notificaciones/estado": "red" });
    simularPush({ permiso: "granted", suscrita: "https://fcm.googleapis.com/fcm/send/x" });
    const { result } = renderHook(() => useNotificaciones());
    await waitFor(() => expect(result.current.estado).toBe("error"));
  });
});
