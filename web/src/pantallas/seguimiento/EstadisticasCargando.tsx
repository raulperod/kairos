// El esqueleto de Estadísticas va aparte: también es lo que se ve mientras baja su archivo, así
// que no puede arrastrar la carga diferida.
export function EstadisticasCargando() {
  return (
    <div className="cal-charola seg-charola" data-testid="seg-charola" aria-busy="true">
      <div className="esqueleto esqueleto--estad" aria-hidden="true">
        <span className="esqueleto__barra esqueleto__barra--resumen" />
        <span className="esqueleto__barra esqueleto__barra--corta" />
        <span className="esqueleto__barra esqueleto__barra--titulo" />
        <span className="esqueleto__barra esqueleto__barra--titulo" />
        <span className="esqueleto__barra esqueleto__barra--titulo" />
      </div>
    </div>
  );
}
