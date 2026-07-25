import { Component, type ErrorInfo, type ReactNode } from "react";
import { AdminErrorFallback } from "./AdminErrorFallback";

interface Props {
  children: ReactNode;
  title?: string;
  compact?: boolean;
  onReset?: () => void;
}

interface State {
  error: Error | null;
}

export class AdminErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // eslint-disable-next-line no-console
    console.error("[AdminErrorBoundary]", error, info.componentStack);
  }

  reset = () => {
    this.props.onReset?.();
    this.setState({ error: null });
  };

  render() {
    if (this.state.error) {
      return (
        <AdminErrorFallback
          error={this.state.error}
          reset={this.reset}
          title={this.props.title}
          compact={this.props.compact}
        />
      );
    }
    return this.props.children;
  }
}
