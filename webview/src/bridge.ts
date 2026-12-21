/** The view's only link to the extension. Tests pass in a pretend one. */
import type { ToHost } from './protocol';

export interface Bridge<Out = ToHost> {
  post(message: Out): void;
  /** Gets whatever arrives, unchecked. Returns a function that unsubscribes. */
  subscribe(listener: (data: unknown) => void): () => void;
  /** Survives the view being hidden and rebuilt. */
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
};

/** May be called only once per page. */
export function vscodeBridge<Out = ToHost>(): Bridge<Out> {
  const api = acquireVsCodeApi();
  return {
    post: (message) => api.postMessage(message),
    subscribe(listener) {
      const onMessage = (event: MessageEvent) => listener(event.data);
      window.addEventListener('message', onMessage);
      return () => window.removeEventListener('message', onMessage);
    },
    getState: () => api.getState(),
    setState: (state) => api.setState(state),
  };
}
