import type * as jose from "jose";

type JoseModule = typeof jose;

const nativeImport = new Function("specifier", "return import(specifier)") as (
  specifier: string,
) => Promise<JoseModule>;

let josePromise: Promise<JoseModule> | undefined;

export function loadJose(): Promise<JoseModule> {
  josePromise ??= nativeImport("jose");
  return josePromise;
}
