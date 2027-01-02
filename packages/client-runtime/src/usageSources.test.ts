import { EnvironmentId } from "@lathe/contracts/baseSchemas";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@lathe/contracts/settings";
import { applyServerSettingsPatch } from "@lathe/shared/serverSettings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vite-plus/test";

import type { ProvidersEnvironment } from "./providersMatrix.ts";
import {
  buildUsageSourceRows,
  saveUsageSource,
  usageSourceForm,
  usageSourceId,
  usageSourceView,
} from "./usageSources.ts";

describe("adding usage limit sources", () => {
  it.each([["http://proxy.test:8318/hub-a", "http://proxy.test:8318/hub-b"]])(
    "retains saved configurations for %s and %s",
    (firstUrl, secondUrl) => {
      let settings: ServerSettings = DEFAULT_SERVER_SETTINGS;
      const sources = [
        [firstUrl, "First hub", "first-key"],
        [secondUrl, "Second hub", "second-key"],
        [`${secondUrl}/extra`, "Third hub", "third-key"],
      ] as const;
      for (const [url, label, managementKey] of sources) {
        const id = usageSourceId(url, settings.usageLimitSources);
        settings = applyServerSettingsPatch(settings, {
          usageLimitSources: {
            [id]: { kind: "cliproxy", url, label, managementKey, enabled: true },
          },
        });
      }
      expect(Object.values(settings.usageLimitSources)).toEqual(
        sources.map(([url, label, managementKey]) => ({
          kind: "cliproxy",
          url,
          label,
          managementKey,
          enabled: true,
        })),
      );
    },
  );

  it("gives a gateway its own entry beside a hub at the same URL", () => {
    const url = "https://proxy.test";
    const hub = usageSourceId(url, DEFAULT_SERVER_SETTINGS.usageLimitSources, "cliproxy");
    const settings = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      usageLimitSources: { [hub]: { kind: "cliproxy", url, managementKey: "key", enabled: true } },
    });
    const gateway = usageSourceId(url, settings.usageLimitSources, "iris");
    expect([hub, gateway]).toEqual(["cliproxy-proxy.test", "iris-proxy.test"]);
    const saved = applyServerSettingsPatch(settings, {
      usageLimitSources: {
        [gateway]: {
          kind: "iris",
          url,
          issuer: "https://auth.test/realms/main",
          clientId: "lathe",
          clientSecret: "",
          enabled: true,
        },
      },
    });
    // Adding the gateway again updates it, not the hub.
    expect(usageSourceId(url, saved.usageLimitSources, "iris")).toBe(gateway);
  });
});

describe("editing a usage limit source", () => {
  const url = "https://hub.test";
  const environment = (id: string, managementKey: string, enabled: boolean) =>
    ({
      environmentId: EnvironmentId.make(id),
      label: id,
      machine: "laptop",
      online: true,
      canManage: true,
      canWriteSettings: true,
      providers: [],
      config: {
        settings: {
          ...DEFAULT_SERVER_SETTINGS,
          usageLimitSources: { [`${id}-hub`]: { kind: "http", url, managementKey, enabled } },
        },
      },
    }) as unknown as ProvidersEnvironment;
  const environments = [environment("a", "marker-a", false), environment("b", "marker-b", true)];
  const [row] = buildUsageSourceRows(environments);
  it("does not overwrite an Iris gateway when a quota source changes during editing", async () => {
    const form = usageSourceForm(environments, row!);
    const view = usageSourceView(form, environments);
    const iris = {
      kind: "iris",
      url,
      issuer: "https://login.test",
      clientId: "demo",
      clientSecret: "",
      enabled: true,
    } as const;
    const writes: unknown[] = [];
    const { outcome } = await saveUsageSource(
      view.targets.chosen,
      form,
      view.source!,
      (id) => ({ [id + "-hub"]: iris }),
      async (_, patch) => {
        writes.push(patch);
        return AsyncResult.success(null);
      },
    );
    expect(writes).toEqual([]);
    expect(outcome.failed).toHaveLength(2);
  });

  it.each([
    { patch: { label: "Work" }, keys: ["marker-a", "marker-b"], asksAgain: false },
    { patch: { url: "https://other.test" }, keys: ["", ""], asksAgain: true },
  ])("keeps each environment's own key and switch: $patch", async ({ patch, keys, asksAgain }) => {
    const form = { ...usageSourceForm(environments, row!), ...patch };
    const view = usageSourceView(form, environments);
    expect(view.keyNote !== null).toBe(asksAgain);
    const written: unknown[] = [];
    await saveUsageSource(
      view.targets.chosen,
      form,
      view.source!,
      (id) =>
        environments.find(({ environmentId }) => environmentId === id)?.config?.settings
          .usageLimitSources,
      async (_, { usageLimitSources }) => {
        written.push(usageLimitSources);
        return AsyncResult.success(null);
      },
    );
    const saved = { kind: "http", url, ...patch };
    expect(written).toEqual([
      { "a-hub": { ...saved, managementKey: keys[0], enabled: false } },
      { "b-hub": { ...saved, managementKey: keys[1], enabled: true } },
    ]);
  });
});

it("lists a loopback quota source once per environment", () => {
  const environment = (id: string, url: string) =>
    ({
      environmentId: EnvironmentId.make(id),
      label: id,
      online: true,
      config: {
        settings: {
          ...DEFAULT_SERVER_SETTINGS,
          usageLimitSources: { quota: { kind: "http", url, managementKey: "", enabled: true } },
        },
      },
    }) as unknown as ProvidersEnvironment;
  const targets = (url: string) =>
    buildUsageSourceRows([environment("a", url), environment("b", url)]).map(({ cells }) =>
      cells.map((cell) => cell.environment.environmentId),
    );
  expect(targets("https://quota.test/quota")).toEqual([["a", "b"]]);
  expect(targets("http://127.0.0.1:9000/quota")).toEqual([["a"], ["b"]]);
});
