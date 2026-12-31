import { useContext, type ComponentType } from 'react';
import { QueryClient, QueryClientContext, QueryClientProvider } from '@tanstack/react-query';

// Share a cache across the saved-view route, Save and account dialogs,
// including the handoff from browse to 3D.
const client = new QueryClient({
  defaultOptions: { queries: { staleTime: 5 * 60_000, retry: 1 } },
});

export function withQueryClient<Props extends object>(Component: ComponentType<Props>) {
  return function QueryRoot(props: Props) {
    const parent = useContext(QueryClientContext);
    const content = <Component {...props} />;
    return parent ? content : <QueryClientProvider client={client}>{content}</QueryClientProvider>;
  };
}
