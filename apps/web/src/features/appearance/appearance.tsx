"use client";

import { Check, Monitor, Moon, Palette, Sun } from "lucide-react";
import { useTheme, type ThemePreference } from "./theme";
import styles from "@/features/account/account.module.css";

export function Appearance() {
  const { preference, setPreference } = useTheme();
  const options = [
    { value: "light", label: "Claro", description: "Luz, frescura y contraste.", Icon: Sun },
    { value: "dark", label: "Oscuro", description: "Verde profundo y cómodo.", Icon: Moon },
    { value: "system", label: "Sistema", description: "Como tu dispositivo.", Icon: Monitor },
  ] as const;

  return (
    <section className={styles.card} aria-labelledby="appearance-title">
      <div className={styles.sectionHeading}>
        <span className={styles.sectionTag}><Palette size={15} aria-hidden="true" /> TU EXPERIENCIA</span>
        <h2 id="appearance-title">Apariencia</h2>
        <p>Elegí cómo querés ver Falta Gente. Tu preferencia se recordará en este navegador.</p>
      </div>
      <fieldset className={styles.themeFieldset}>
        <legend>Elegí tu tema</legend>
        <div className={styles.themeGrid}>
          {options.map(({ value, label, description, Icon }) => (
            <label key={value} className={styles.themeCard} data-selected={preference === value}>
              <input type="radio" name="theme" value={value} aria-label={label} checked={preference === value} onChange={() => setPreference(value as ThemePreference)} />
              <span className={`${styles.themePreview} ${styles[`preview${value}`]}`} aria-hidden="true">
                <span className={styles.mockHeader} />
                <span className={styles.mockSurface}><i /><i /></span>
              </span>
              <span className={styles.themeCardText}>
                <span className={styles.themeIcon}><Icon size={19} aria-hidden="true" /></span>
                <strong>{label}</strong>
                <span className={styles.themeCheck}><Check size={14} aria-hidden="true" /></span>
              </span>
              <small>{description}</small>
            </label>
          ))}
        </div>
      </fieldset>
      <p className={styles.appearanceHint}>La opción «Sistema» sigue automáticamente el modo claro u oscuro de tu dispositivo.</p>
    </section>
  );
}
