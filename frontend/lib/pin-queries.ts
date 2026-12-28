








type PinnedQuery = {
  queryKey: readonly unknown[];
  queryHash: string;
  options: object;
  isActive: () => boolean;
};
type PinOptions = { queryKey: readonly unknown[]; queryHash: string; enabled: false };

export function pinActiveQueries(
  client: { getQueryCache: () => { getAll: () => PinnedQuery[] } },
  observe: (options: PinOptions) => () => void,
): () => void {
  const stops = client
    .getQueryCache()
    .getAll()

    .filter((query) => query.isActive())
    .map((query) => {



      const {
        onSuccess: _s,
        onError: _e,
        onSettled: _d,
        ...options
      } = query.options as {
        onSuccess?: unknown;
        onError?: unknown;
        onSettled?: unknown;
      };
      return observe({
        ...options,
        queryKey: query.queryKey,
        queryHash: query.queryHash,
        enabled: false,
      });
    });
  return () => stops.forEach((stop) => stop());
}
