import { invoke as invokeTauri, type InvokeArgs, type InvokeOptions } from "@tauri-apps/api/core";
import { UserError } from "./i18n";

/** A failure of the app's native part, which writes them all for the user (`forUser` there), with the
 * kind as `code` where there is one. */
export class NativeError extends UserError {
  constructor(
    message: string,
    readonly code: string | undefined,
  ) {
    super(message);
  }
}

/** Runs a command of the desktop app's native part (`apps/desktop/src-tauri`), its failures as
 * `NativeError`. */
export const invoke = <T>(command: string, args?: InvokeArgs, options?: InvokeOptions) =>
  invokeTauri<T>(command, args, options).catch((e: string | { message: string; code?: string }) => {
    throw typeof e === "string" ? new NativeError(e, undefined) : new NativeError(e.message, e.code);
  });
