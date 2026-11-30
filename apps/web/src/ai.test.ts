import { expect, test } from "vitest";
import { localAiConfig, localAiSettings } from "./ai";

test("settings kept here for ECNU, no longer a preset, go on as a custom provider; from before the model saw pictures, it does not; from before the format, it is Chat Completions", () => {
  const ecnu = { provider: "ecnu", base_url: "https://chat.ecnu.edu.cn/open/api/v1", model: "ecnu-max", thinking: "off", api_key: "sk-1" };
  localStorage.setItem("ai:u1", JSON.stringify(ecnu));
  expect(localAiConfig("u1")).toEqual({ ...ecnu, provider: "custom", vision: false, format: "chat" });
  const deepseek = { ...ecnu, provider: "deepseek", vision: true };
  localStorage.setItem("ai:u1", JSON.stringify(deepseek));
  expect(localAiConfig("u1")).toEqual({ ...deepseek, format: "chat" });
  const responses = { ...ecnu, provider: "custom", vision: false, format: "responses" };
  localStorage.setItem("ai:u1", JSON.stringify(responses));
  expect(localAiConfig("u1")).toEqual(responses);
  localStorage.clear();
  expect(localAiConfig("u1")).toBeNull();
});

test("of several configs kept here, the one in use is taken once it has its key; one kept before there could be more is the only one, by the user's id", () => {
  const config = { provider: "custom", base_url: "https://x.test/v1", model: "a", thinking: "off", vision: false, format: "chat", api_key: "sk-1" } as const;
  localStorage.setItem("ai:u1", JSON.stringify(config));
  expect(localAiSettings("u1")).toEqual({ configs: [{ id: "u1", name: null, config }], active: "u1" });
  const b = { ...config, model: "b" };
  const two = { configs: [{ id: "c1", name: null, config }, { id: "c2", name: "贵的", config: b }], active: "c2" };
  localStorage.setItem("ai:u1", JSON.stringify(two));
  expect(localAiConfig("u1")).toEqual(b);
  // Moved here from the server, which does not hand keys back.
  localStorage.setItem("ai:u1", JSON.stringify({ ...two, configs: [two.configs[0], { ...two.configs[1], config: { ...b, api_key: "" } }] }));
  expect(localAiConfig("u1")).toBeNull();
  localStorage.clear();
});
