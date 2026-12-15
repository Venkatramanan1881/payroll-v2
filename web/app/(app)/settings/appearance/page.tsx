"use client";
import { useEffect, useState } from "react";
import { Card, Icon, PageHead } from "@/components/ui";
import { Mode, PALETTES, setPalette, setTheme } from "@/lib/theme";

/** Personal appearance: light/dark and the colour theme. Saved in this browser only. */
export default function Appearance() {
  const [mode, setMode] = useState<Mode>("dark");
  const [palette, setPal] = useState("mono");
  useEffect(() => {
    const h = document.documentElement;
    setMode(h.dataset.theme === "light" ? "light" : "dark");
    setPal(h.dataset.palette || "mono");
  }, []);

  return (
    <>
      <PageHead title="Appearance" />
      <div className="stack">
        <Card title="Mode">
          <div className="theme-picks" role="radiogroup" aria-label="Mode">
            {(["light", "dark"] as const).map((m) => (
              <button key={m} role="radio" aria-checked={mode === m} className={`theme-pick${mode === m ? " on" : ""}`} onClick={() => { setTheme(m); setMode(m); }}>
                <span className={`theme-preview ${m}`}><i /><i /><i /></span>
                <span className="theme-label"><Icon name={m === "light" ? "light_mode" : "dark_mode"} /> {m === "light" ? "Light" : "Dark"}</span>
              </button>
            ))}
          </div>
        </Card>
        <Card title="Colour theme">
          <div className="theme-picks" role="radiogroup" aria-label="Colour theme">
            {PALETTES.map((p) => (
              <button key={p.key} role="radio" aria-checked={palette === p.key} className={`theme-pick${palette === p.key ? " on" : ""}`} onClick={() => { setPalette(p.key); setPal(p.key); }}>
                <span className="theme-swatch" style={{ background: p.key === "mono" ? "linear-gradient(135deg, #000 50%, #fff 50%)" : p.swatch }} />
                <span className="theme-label">{p.label}</span>
                {palette === p.key && <Icon name="check_circle" fill />}
              </button>
            ))}
          </div>
          <p className="muted small" style={{ marginTop: 12 }}>Saved in this browser only.</p>
        </Card>
        <Card title="Credits">
          <p className="muted small" style={{ margin: 0 }}>
            Tab bar: Gooey nav from <a href="https://www.rareui.com" target="_blank" rel="noreferrer">Rare UI (rareui.com)</a>.
          </p>
        </Card>
      </div>
    </>
  );
}
