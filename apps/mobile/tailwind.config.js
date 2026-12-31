const tokens = require("@goal-app/design-tokens/tokens.json");
const { fontSize } = require("tailwindcss/defaultTheme");

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./app/**/*.{js,jsx,ts,tsx}",
    "./components/**/*.{js,jsx,ts,tsx}",
    "./lib/**/*.{js,jsx,ts,tsx}",
  ],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      // Keep the type scale. Fixed web line boxes clip Noto Sans Thai on iOS.
      fontSize: Object.fromEntries(
        ["2xl", "3xl", "4xl", "5xl"].map((size) => [size, fontSize[size][0]]),
      ),
      colors: {
        navigation: tokens.semantic.navigation,
        league: tokens.semantic.league,
        accent: tokens.semantic.accent,
        "accent-foreground": tokens.semantic.onAccent,
        "primary-foreground": tokens.semantic.onPrimary,
        "foreground-warm": tokens.semantic.foregroundWarm,
        destructive: tokens.semantic.danger,
        success: tokens.semantic.success,
        background: tokens.semantic.background,
        border: tokens.semantic.border,
        foreground: tokens.semantic.foreground,
        muted: tokens.semantic.muted,
        primary: tokens.semantic.primary,
        surface: tokens.semantic.surface,
        "surface-elevated": tokens.semantic.surfaceElevated,
      },
      borderRadius: Object.fromEntries(
        Object.entries(tokens.radius).map(([key, px]) => [key, px + "px"]),
      ),
      fontFamily: {
        "body-semibold": ["HankenGrotesk_600SemiBold"],
        body: ["HankenGrotesk_400Regular"],
        "body-thai": ["NotoSansThai_400Regular"],
        headline: ["Anton_400Regular"],
        "headline-thai": ["NotoSansThai_700Bold"],
        label: ["JetBrainsMono_600SemiBold"],
      },
    },
  },
  plugins: [],
};
