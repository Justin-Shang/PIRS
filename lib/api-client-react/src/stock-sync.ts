import { useMutation, useQueryClient } from "@tanstack/react-query";
import { customFetch } from "./custom-fetch";

export interface StockSyncResult {
  ok: boolean;
  code: string;
  updated_at: string;
  metrics: Record<string, unknown>;
}

export interface BatchSyncResult {
  ok: boolean;
  total: number;
  succeeded: number;
  failed: number;
  results: { code: string; ok: boolean; error?: string }[];
}

export const syncStock = async (code: string): Promise<StockSyncResult> => {
  return customFetch<StockSyncResult>(`/api/stocks/${code}/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
  });
};

export const batchSyncStocks = async (codes?: string[]): Promise<BatchSyncResult> => {
  return customFetch<BatchSyncResult>("/api/stocks/sync/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ codes: codes ?? [] }),
  });
};

export const useSyncStock = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => syncStock(code),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["watchlist"] });
    },
  });
};

export const useBatchSyncStocks = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (codes?: string[]) => batchSyncStocks(codes),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["watchlist"] });
    },
  });
};
