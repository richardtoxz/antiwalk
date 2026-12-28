"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { HttpError, NETWORK_ERROR_STATUS } from "@/lib/transport/http";

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function shouldRetryQuery(failures: number, error: unknown): boolean {
  if (failures >= 2) return false;
  if (isAbortError(error)) return false;
  if (error instanceof HttpError) {
    if (error.status === NETWORK_ERROR_STATUS) return false;
    if (
      error.status >= 400 &&
      error.status < 500 &&
      error.status !== 408 &&
      error.status !== 429
    ) {
      return false;
    }
  }
  return true;
}

export default function QueryProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // The connection monitor retries unreachable servers itself; permanent 4xx and aborts are not retried.
            retry: shouldRetryQuery,
            refetchOnWindowFocus: false,
            // Much of what is asked for is on the device. Without internet a request has to run, and fail, not wait.
            networkMode: "always",
            // The connection monitor refreshes everything once the API answers; on the "online" event it would come twice.
            refetchOnReconnect: false,
          },
          mutations: { networkMode: "always" },
        },
      })
  );

  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}
