import { Component, type ReactNode } from "react";

/** A section that fails to render shows its own message; the rest of the page stays. */
export class SectionBoundary extends Component<{ title: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <div className="card" role="alert"><p>{this.props.title}</p></div> : this.props.children;
  }
}
