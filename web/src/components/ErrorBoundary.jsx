import { Component } from 'react';
import { TriangleAlert } from 'lucide-react';

/**
 * Un errore imprevisto in una pagina non lascia lo schermo vuoto: mostra un messaggio e il modo di ripartire.
 * `resetKey` (es. l'indirizzo della pagina) fa riprovare quando cambia.
 */
export class ErrorBoundary extends Component {
  state = { error: null, key: this.props.resetKey };

  static getDerivedStateFromError(error) {
    return { error };
  }

  static getDerivedStateFromProps(props, state) {
    return props.resetKey === state.key ? null : { error: null, key: props.resetKey };
  }

  componentDidCatch(error) {
    console.error(error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="card mx-auto mt-10 max-w-lg p-6 text-center">
        <TriangleAlert className="mx-auto h-8 w-8 text-warn" />
        <h1 className="mt-3 font-semibold">Questa pagina non si è aperta correttamente</h1>
        <p className="mt-1 text-sm text-muted">
          Si è verificato un errore imprevisto nell'interfaccia. Il monitoraggio e le notifiche continuano a
          funzionare.
        </p>
        <button className="btn-primary mt-5" onClick={() => window.location.reload()}>
          Ricarica la pagina
        </button>
      </div>
    );
  }
}
