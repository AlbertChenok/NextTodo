// Files in and out of a browser: a download, and a file the user picks.

/** Downloads `b`, named `name`. */
export function download(name: string, b: Blob) {
  const url = URL.createObjectURL(b);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // Once the browser has taken it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Asks the user for a file of the types `accept` lists; null when they cancel. */
export function pick(accept: string): Promise<File | null> {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  return new Promise((resolve) => {
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}
