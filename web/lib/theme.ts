/** Colour themes in app/theme.css; `swatch` is what the picker shows. */
export const PALETTES = [
  { key: "mono", label: "Black & white", swatch: "#808080" },
  { key: "violet", label: "Violet", swatch: "#8b7cf6" },
  { key: "blue", label: "Blue", swatch: "#2563eb" },
  { key: "indigo", label: "Indigo", swatch: "#4f46e5" },
  { key: "teal", label: "Teal", swatch: "#0d9488" },
  { key: "green", label: "Green", swatch: "#059669" },
  { key: "orange", label: "Orange", swatch: "#ea580c" },
  { key: "rose", label: "Rose", swatch: "#e11d48" },
] as const;
export type Mode = "dark" | "light";

// Remembered per browser; app/layout.tsx applies both before paint.
function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
  // The top-bar light/dark button listens so it shows the right icon.
  window.dispatchEvent(new Event("themechange"));
}

/** Sets light/dark on <html data-theme>. */
export function setTheme(value: Mode) {
  document.documentElement.dataset.theme = value;
  save("theme", value);
}

/** Sets the colour theme on <html data-palette>. */
export function setPalette(value: string) {
  document.documentElement.dataset.palette = value;
  save("palette", value);
}
