import { Component, type ReactNode } from "react";

interface Props {
  /** Lo que se muestra si algo de `children` falla al pintarse (p. ej. un `import()` que no llegó). */
  alFallar(reintentar: () => void): ReactNode;
  /** Se llama al pulsar "Reintentar", antes de volver a pintar `children`. */
  alReintentar?(): void;
  children: ReactNode;
}

/**
 * Límite de error mínimo: si un hijo lanza al pintarse, muestra `alFallar` en su lugar, sin
 * tumbar el resto de la pantalla. React solo ofrece esto con un componente de clase.
 */
export class LimiteDeError extends Component<Props, { fallo: boolean }> {
  state = { fallo: false };

  static getDerivedStateFromError() {
    return { fallo: true };
  }

  reintentar = () => {
    this.props.alReintentar?.();
    this.setState({ fallo: false });
  };

  render() {
    return this.state.fallo ? this.props.alFallar(this.reintentar) : this.props.children;
  }
}
