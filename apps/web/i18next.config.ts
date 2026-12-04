import { defineConfig } from "i18next-cli";

// The English the interface is translated into (docs/design/languages.md); its Chinese texts are their own keys.
export default defineConfig({
  locales: ["en"],
  extract: {
    input: ["src/**/*.{ts,tsx}"],
    ignore: ["src/**/*.test.{ts,tsx}"],
    output: "src/locales/{{language}}.json",
    functions: ["tr"],
    transComponents: [],
    keySeparator: false,
    nsSeparator: false,
    defaultNS: false,
  },
});
