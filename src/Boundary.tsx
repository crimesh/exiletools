import { Component, type ReactNode } from "react";

/** A window with no address bar and no reload has no other way to show a crash: without this the
 * overlay stays a black rectangle until the app restarts. */
export class Boundary extends Component<{ children: ReactNode }, { error?: unknown }> {
  override state: { error?: unknown } = {};

  static getDerivedStateFromError(error: unknown): { error: unknown } {
    return { error };
  }

  override render() {
    if (this.state.error === undefined) return this.props.children;
    const message =
      this.state.error instanceof Error
        ? this.state.error.message
        : typeof this.state.error === "string"
          ? this.state.error
          : "unexpected error";
    return (
      <div className="crash">
        <strong>this window broke</strong>
        <p>{message}</p>
        <button className="linklike" onClick={() => this.setState({ error: undefined })}>
          try again
        </button>
      </div>
    );
  }
}
