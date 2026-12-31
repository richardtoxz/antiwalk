import { BACKEND_BASE_URL } from "./config.ts";
import { reportReachable, reportTimeout, reportUnreachable } from "./connection.ts";

/** Status used for requests that never reached the server. */
export const NETWORK_ERROR_STATUS = 0;

export interface FetchJsonOptions extends RequestInit {
  timeoutMs?: number;
}

export class HttpError extends Error {
  status: number;
  details: unknown;

  constructor(message: string, status: number, details: unknown) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.details = details;
  }
}

const REFUSED_PAUSE_MS = 5 * 60_000;

/** False for a while after the server refused a request for being one too many: asking by itself only prolongs it. */
export function mayAskAgain({ error, errorUpdatedAt }: { error: unknown; errorUpdatedAt: number }, now = Date.now()): boolean {
  return !(error instanceof HttpError && error.status === 429 && now - errorUpdatedAt < REFUSED_PAUSE_MS);
}

function buildUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }

  return `${BACKEND_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

function isJsonContentType(contentType: string): boolean {
  return /\bapplication\/(?:[\w.+-]+\+)?json\b/i.test(contentType);
}

function createAbortError(): DOMException {
  return new DOMException("The operation was aborted.", "AbortError");
}

export async function fetchJson<T>(
  path: string,
  options: FetchJsonOptions = {}
): Promise<T> {
  const { timeoutMs = 15000, headers, signal, ...rest } = options;

  if (signal?.aborted) {
    throw signal.reason !== undefined ? signal.reason : createAbortError();
  }

  const controller = new AbortController();
  let timedOut = false;

  const timeoutId = globalThis.setTimeout(() => {
    timedOut = true;
    void reportTimeout();
    controller.abort(new DOMException("Request timeout", "TimeoutError"));
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort(signal?.reason);
  };
  signal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    const response = await fetch(buildUrl(path), {
      ...rest,
      headers: {
        Accept: "application/json",
        ...headers,
      },
      signal: controller.signal,
    });

    // Only report reachable on non-5xx responses so upstream 503s don't oscillate connection state.
    if (response.status < 500) {
      reportReachable();
    }

    const contentType = response.headers.get("content-type") ?? "";
    const isJson = isJsonContentType(contentType);
    let payload: unknown = null;

    if (response.status === 204) {
      if (!response.ok) {
        throw new HttpError(
          `Request failed with status ${response.status}`,
          response.status,
          null
        );
      }
      return null as T;
    }

    if (isJson) {
      try {
        payload = await response.json();
      } catch (parseError) {
        if (timedOut) {
          throw new HttpError("Request timeout", 408, null);
        }
        if (signal?.aborted) {
          throw signal.reason !== undefined ? signal.reason : parseError;
        }
        if (!response.ok) {
          throw new HttpError(
            `Request failed with status ${response.status}`,
            response.status,
            null
          );
        }
        throw new HttpError(
          "Invalid JSON response",
          response.status,
          parseError instanceof Error ? parseError.message : null
        );
      }
    } else {
      const text = await response.text();

      if (!response.ok) {
        if (text) {
          try {
            payload = JSON.parse(text);
          } catch {
            payload = text;
          }
        }
        throw new HttpError(
          `Request failed with status ${response.status}`,
          response.status,
          payload
        );
      }

      // Reject 2xx responses that explicitly declare a non-JSON content type (e.g. proxy/captive portal HTML).
      if (contentType.trim() !== "") {
        throw new HttpError(
          `Expected JSON response, got "${contentType}"`,
          response.status,
          text
        );
      }

      if (!text) {
        throw new HttpError("Invalid JSON response", response.status, null);
      }

      try {
        payload = JSON.parse(text);
      } catch {
        throw new HttpError("Invalid JSON response", response.status, text);
      }
    }

    if (!response.ok) {
      throw new HttpError(
        `Request failed with status ${response.status}`,
        response.status,
        payload
      );
    }

    return payload as T;
  } catch (error) {
    if (error instanceof HttpError) {
      throw error;
    }
    if (timedOut) {
      throw new HttpError("Request timeout", 408, null);
    }
    if (signal?.aborted) {
      throw signal.reason !== undefined ? signal.reason : error;
    }
    // fetch rejects with a TypeError when the server cannot be reached at all.
    if (error instanceof TypeError) {
      reportUnreachable();
      throw new HttpError("Network error", NETWORK_ERROR_STATUS, null);
    }
    throw error;
  } finally {
    globalThis.clearTimeout(timeoutId);
    signal?.removeEventListener("abort", onExternalAbort);
  }
}
