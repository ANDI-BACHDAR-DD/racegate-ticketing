/** An error answer from our own API, with the message already written for the person. */
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly fields: Record<string, string> = {}) {
    super(message);
  }
}

type Envelope<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string; fields?: Record<string, string> } };

export async function api<T>(path: string, init?: { method?: "GET" | "POST" | "PATCH"; body?: unknown }): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: init?.method ?? "GET",
      ...(init?.body !== undefined && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) }),
    });
  } catch {
    throw new ApiError(0, "OFFLINE", "Tidak ada koneksi. Periksa internetmu lalu coba lagi.");
  }
  const envelope = (await response.json().catch(() => null)) as Envelope<T> | null;
  if (!envelope) throw new ApiError(response.status, "BAD_RESPONSE", "Server memberi jawaban yang tidak dikenali. Coba lagi.");
  if (!envelope.ok) throw new ApiError(response.status, envelope.error.code, envelope.error.message, envelope.error.fields);
  return envelope.data;
}
