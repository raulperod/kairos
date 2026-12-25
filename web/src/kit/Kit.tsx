import { InterruptorTema } from "../componentes/InterruptorTema";
import { Componentes } from "./Componentes";
import { Fundamentos } from "./Fundamentos";
import { Patrones } from "./Patrones";

const INDICE = [
  ["fundamentos", "Fundamentos"],
  ["componentes", "Componentes"],
  ["patrones", "Patrones"],
];

/** El catálogo vivo: fundamentos, componentes y patrones, con el tema a elegir. */
export function Kit() {
  return (
    // `.app`: el contenedor contra el que responden las hojas de estilo (celular o escritorio).
    <div className="app app--pagina">
      <header className="kit-cabeza">
        <h1>Kit de Kairos</h1>
        <nav aria-label="Índice">
          {INDICE.map(([id, nombre]) => (
            <a key={id} href={`#${id}`}>
              {nombre}
            </a>
          ))}
        </nav>
        <InterruptorTema />
      </header>
      <main className="app__columna kit-cuerpo">
        <Fundamentos />
        <Componentes />
        <Patrones />
      </main>
    </div>
  );
}
