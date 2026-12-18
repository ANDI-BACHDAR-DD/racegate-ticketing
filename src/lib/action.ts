import "server-only";
import { requireOrganizer } from "./auth";
import { toFailure } from "./http";
import { log } from "./log";

export type Context = Awaited<ReturnType<typeof requireOrganizer>>;
export type Result<T> = { ok: true; data: T } | { ok: false; code: string; message: string; fields?: Record<string, string> };

/** Server actions are public endpoints. Each one checks the session here, then works through row-level security. */
export async function attempt<T>(name: string, work: (context: Context) => Promise<T>): Promise<Result<T>> {
  const context = await requireOrganizer();
  try {
    return { ok: true, data: await work(context) };
  } catch (error) {
    const { status, body } = toFailure(error);
    if (status >= 500) log("error", "action.failed", { action: name, error });
    return { ok: false, ...body.error };
  }
}
