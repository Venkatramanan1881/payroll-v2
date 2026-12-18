"use client";
import { useState } from "react";
import { Button, Card, ErrorBox, Icon, PageHead } from "@/components/ui";
import { api } from "@/lib/api";
import { useAccess, useAction, useCan } from "@/lib/hooks";
import { Mode, PALETTES, setPalette, setTheme } from "@/lib/theme";

/** The organisation's appearance: light/dark and the colour theme, for every admin and employee in it. */
export default function Appearance() {
  const access = useAccess();
  const can = useCan();
  const edit = can("org.settings.edit");
  const act = useAction();
  const html = typeof document === "undefined" ? undefined : document.documentElement.dataset;
  const [saved, setSaved] = useState(access.appearance);
  const [mode, setMode] = useState<Mode>(saved?.mode ?? (html?.theme === "light" ? "light" : "dark"));
  const [palette, setPal] = useState(saved?.palette ?? html?.palette ?? "mono");
  const changed = !saved || saved.mode !== mode || saved.palette !== palette;

  // Preview straight away; it reaches everyone once saved.
  const pickMode = (m: Mode) => { setMode(m); setTheme(m); };
  const pickPalette = (p: string) => { setPal(p); setPalette(p); };
  const save = () =>
    act.run(() => api<{ mode: Mode; palette: string }>("/org/appearance", { method: "PUT", body: { mode, palette } })).then((r) => {
      if (!r) return;
      setSaved(r);
      try {
        localStorage.removeItem("theme.own");
      } catch {}
    });

  return (
    <>
      <PageHead title="Appearance" />
      <div className="stack">
        {!edit && <div className="note">Your administrator sets the appearance for everyone in {access.org.name}.</div>}
        <Card title="Mode">
          <div className="theme-picks" role="radiogroup" aria-label="Mode">
            {(["light", "dark"] as const).map((m) => (
              <button key={m} role="radio" aria-checked={mode === m} disabled={!edit} className={`theme-pick${mode === m ? " on" : ""}`} onClick={() => pickMode(m)}>
                <span className={`theme-preview ${m}`}><i /><i /><i /></span>
                <span className="theme-label"><Icon name={m === "light" ? "light_mode" : "dark_mode"} /> {m === "light" ? "Light" : "Dark"}</span>
              </button>
            ))}
          </div>
        </Card>
        <Card title="Colour theme">
          <div className="theme-picks" role="radiogroup" aria-label="Colour theme">
            {PALETTES.map((p) => (
              <button key={p.key} role="radio" aria-checked={palette === p.key} disabled={!edit} className={`theme-pick${palette === p.key ? " on" : ""}`} onClick={() => pickPalette(p.key)}>
                <span className="theme-swatch" style={{ background: p.key === "mono" ? "linear-gradient(135deg, #000 50%, #fff 50%)" : p.swatch }} />
                <span className="theme-label">{p.label}</span>
                {palette === p.key && <Icon name="check_circle" fill />}
              </button>
            ))}
          </div>
        </Card>
        {edit && (
          <div className="stack">
            <ErrorBox error={act.error} />
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <Button kind="main" icon="groups" disabled={act.busy || !changed} onClick={save}>
                {act.busy ? "Saving…" : "Apply to everyone"}
              </Button>
              <span className="muted small">
                {changed ? "Every admin and employee in your organisation gets this the next time they open the app." : "In use across your organisation."}
              </span>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
