import { defineConfig } from "i18next-cli";

// The languages the interface is translated into (docs/design/languages.md#加一种语言); its Chinese texts are
// their own keys.
export default defineConfig({
  locales: ["en"],
  extract: {
    input: ["src/**/*.{ts,tsx}"],
    ignore: ["src/**/*.test.{ts,tsx}", "src/browser/wasm/**"],
    output: "src/locales/{{language}}.json",
    functions: ["tr"],
    transComponents: [],
    keySeparator: false,
    nsSeparator: false,
    defaultNS: false,
  },
});
