import { Component } from "react";

export default class StoreErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;

    return (
      <main className="checkout-page">
        <div className="page-container checkout-shell">
          <section className="checkout-state checkout-state--error" role="alert">
            <h1>Something went wrong</h1>
            <p>Try reloading the page or return to the store.</p>
            <button type="button" className="outline-button" onClick={() => window.location.reload()}>Reload page</button>
            <a className="login-back" href="/">Back to store</a>
          </section>
        </div>
      </main>
    );
  }
}
