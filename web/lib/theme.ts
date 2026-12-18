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

/** Sets light/dark on <html data-theme>. `own`: the person flipped it themselves (top-bar button), so the
 *  organisation's mode no longer overrides it in this browser. */
export function setTheme(value: Mode, own = false) {
  document.documentElement.dataset.theme = value;
  save("theme", value);
  if (own) {
    try {
      localStorage.setItem("theme.own", "1");
    } catch {}
  }
}

/** The organisation's appearance (from /me/access), applied for everyone in it. The colour theme always follows
 *  it; light/dark too, unless this browser's user flipped the top-bar button. */
export function applyOrgLook(look: { mode: Mode; palette: string } | null | undefined) {
  if (!look) return;
  let own = false;
  try {
    own = localStorage.getItem("theme.own") === "1";
  } catch {}
  if (document.documentElement.dataset.palette !== look.palette) setPalette(look.palette);
  if (!own && document.documentElement.dataset.theme !== look.mode) setTheme(look.mode);
}

/** Sets the colour theme on <html data-palette>. */
export function setPalette(value: string) {
  document.documentElement.dataset.palette = value;
  save("palette", value);
}
