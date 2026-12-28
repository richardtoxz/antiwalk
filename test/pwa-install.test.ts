import test from "node:test";
import assert from "node:assert/strict";

type InstallModule = typeof import("../lib/pwa/install.ts");

interface FakeBrowserOptions {
  userAgent?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
  displayModes?: string[];
  storageThrows?: boolean;
}

class FakeWindow extends EventTarget {
  private readonly modes: Set<string>;

  constructor(displayModes: string[]) {
    super();
    this.modes = new Set(displayModes);
  }

  matchMedia(query: string): { matches: boolean } {
    return { matches: this.modes.has(query) };
  }
}

class FakeStorage {
  private readonly data = new Map<string, string>();
  private readonly throws: boolean;

  constructor(throws = false) {
    this.throws = throws;
  }

  getItem(key: string): string | null {
    if (this.throws) throw new Error("storage disabled");
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.throws) throw new Error("storage disabled");
    this.data.set(key, value);
  }
}

let caseCounter = 0;

async function withFakeBrowser<T>(
  options: FakeBrowserOptions,
  run: (mod: InstallModule, fakeWindow: FakeWindow) => Promise<T> | T,
): Promise<T> {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

  const fakeWindow = new FakeWindow(options.displayModes ?? []);
  const fakeNavigator = {
    userAgent:
      options.userAgent ??
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36",
    maxTouchPoints: options.maxTouchPoints ?? 0,
    standalone: options.standalone,
  };
  const fakeStorage = new FakeStorage(options.storageThrows);

  Object.defineProperty(globalThis, "window", {
    value: fakeWindow,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "navigator", {
    value: fakeNavigator,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "localStorage", {
    value: fakeStorage,
    configurable: true,
    writable: true,
  });

  try {
    const url = new URL(`../lib/pwa/install.ts?case=${++caseCounter}`, import.meta.url);
    const mod = (await import(url.href)) as InstallModule;
    return await run(mod, fakeWindow);
  } finally {
    const restore = (key: string, desc: PropertyDescriptor | undefined) => {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    };
    restore("window", prevWindow);
    restore("navigator", prevNavigator);
    restore("localStorage", prevStorage);
  }
}

function makeBeforeInstallPromptEvent(opts: {
  prompt?: () => Promise<void>;
  outcome?: "accepted" | "dismissed";
  rejectChoice?: Error;
}): Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
} {
  const event = new Event("beforeinstallprompt", { cancelable: true }) as Event & {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
  };
  event.prompt = opts.prompt ?? (async () => undefined);
  event.userChoice = opts.rejectChoice
    ? Promise.reject(opts.rejectChoice)
    : Promise.resolve({ outcome: opts.outcome ?? "accepted" });
  // Prevent unhandled rejection before promptInstall() awaits userChoice.
  event.userChoice.catch(() => undefined);
  return event;
}

test("detects installed state for standalone, minimal-ui, and navigator.standalone", async () => {
  await withFakeBrowser({ displayModes: ["(display-mode: standalone)"] }, (mod) => {
    assert.deepEqual(mod.readInstallState(), { kind: "installed" });
  });

  await withFakeBrowser({ displayModes: ["(display-mode: minimal-ui)"] }, (mod) => {
    assert.deepEqual(mod.readInstallState(), { kind: "installed" });
  });

  await withFakeBrowser({ standalone: true }, (mod) => {
    assert.deepEqual(mod.readInstallState(), { kind: "installed" });
  });
});

test("detects the iOS browsers that can add to the home screen and excludes webviews", async () => {
  const iphoneSafari =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1";
  await withFakeBrowser({ userAgent: iphoneSafari }, (mod) => {
    assert.deepEqual(mod.readInstallState(), { kind: "ios" });
  });

  const ipadSafari =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15";
  await withFakeBrowser({ userAgent: ipadSafari, maxTouchPoints: 5 }, (mod) => {
    assert.deepEqual(mod.readInstallState(), { kind: "ios" });
  });

  // Desktop macOS Safari (no touch points) is not iOS.
  await withFakeBrowser({ userAgent: ipadSafari, maxTouchPoints: 0 }, (mod) => {
    assert.deepEqual(mod.readInstallState(), { kind: "unavailable" });
  });

  const otherBrowsers = [
    // Chrome iOS
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/128.0.6613.98 Mobile/15E148 Safari/604.1",
    // Firefox iOS
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/129.0 Mobile/15E148 Safari/605.1.15",
    // Edge iOS
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 EdgiOS/128.0 Mobile/15E148 Safari/605.1.15",
  ];
  for (const userAgent of otherBrowsers) {
    await withFakeBrowser({ userAgent }, (mod) => {
      assert.deepEqual(mod.readInstallState(), { kind: "ios" }, userAgent);
    });
  }

  const webviews = [
    // Opera iOS
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) OPiOS/4.0.0 Mobile/15E148 Safari/604.1",
    // Google Search App
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/332.0 Mobile/15E148 Safari/604.1",
    // DuckDuckGo iOS
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 DuckDuckGo/7 Mobile/15E148 Safari/604.1",
    // Facebook in-app webview (FBAN / FBAV)
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari/604.1 [FBAN/FBIOS;FBAV/476.0]",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari/604.1 FBAV/476.0",
    // Instagram in-app webview
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari/604.1 Instagram 345.0",
  ];

  for (const userAgent of webviews) {
    await withFakeBrowser({ userAgent }, (mod) => {
      assert.deepEqual(mod.readInstallState(), { kind: "unavailable" }, userAgent);
    });
  }
});

test("promptInstall refreshes state in finally even when prompt() or userChoice rejects", async () => {
  await withFakeBrowser({}, async (mod, fakeWindow) => {
    let notifications = 0;
    const unsubscribe = mod.subscribeInstallState(() => {
      notifications += 1;
    });

    const failingPrompt = makeBeforeInstallPromptEvent({
      prompt: async () => {
        throw new Error("user gesture required");
      },
    });
    fakeWindow.dispatchEvent(failingPrompt);
    assert.equal(failingPrompt.defaultPrevented, true);
    assert.deepEqual(mod.readInstallState(), { kind: "prompt" });
    assert.equal(notifications, 1);

    await assert.rejects(() => mod.promptInstall(), /user gesture required/);

    // State must still transition away from "prompt" and notify subscribers via finally { refresh(); }.
    assert.deepEqual(mod.readInstallState(), { kind: "unavailable" });
    assert.equal(notifications, 2);
    assert.equal(await mod.promptInstall(), false);

    // Also cover userChoice rejection.
    const failingChoice = makeBeforeInstallPromptEvent({
      rejectChoice: new Error("prompt cancelled abnormally"),
    });
    fakeWindow.dispatchEvent(failingChoice);
    assert.deepEqual(mod.readInstallState(), { kind: "prompt" });
    assert.equal(notifications, 3);

    await assert.rejects(() => mod.promptInstall(), /prompt cancelled abnormally/);
    assert.deepEqual(mod.readInstallState(), { kind: "unavailable" });
    assert.equal(notifications, 4);

    unsubscribe();
  });
});

test("promptInstall acceptance, dismissal, appinstalled, and dismiss storage behave consistently", async () => {
  await withFakeBrowser({}, async (mod, fakeWindow) => {
    assert.equal(mod.readInstallStateOnServer(), mod.readInstallStateOnServer());
    assert.deepEqual(mod.readInstallStateOnServer(), { kind: "unavailable" });

    // Dismissed prompt returns false and resets state to unavailable.
    fakeWindow.dispatchEvent(makeBeforeInstallPromptEvent({ outcome: "dismissed" }));
    assert.deepEqual(mod.readInstallState(), { kind: "prompt" });
    assert.equal(await mod.promptInstall(), false);
    assert.deepEqual(mod.readInstallState(), { kind: "unavailable" });

    // Accepted prompt returns true and marks app as installed.
    fakeWindow.dispatchEvent(makeBeforeInstallPromptEvent({ outcome: "accepted" }));
    assert.equal(await mod.promptInstall(), true);
    assert.deepEqual(mod.readInstallState(), { kind: "installed" });
  });

  await withFakeBrowser({}, (mod, fakeWindow) => {
    assert.equal(mod.wasDismissedRecently(), false);
    mod.dismissInstall();
    assert.equal(mod.wasDismissedRecently(), true);

    fakeWindow.dispatchEvent(new Event("appinstalled"));
    assert.deepEqual(mod.readInstallState(), { kind: "installed" });
  });

  await withFakeBrowser({ storageThrows: true }, (mod) => {
    assert.equal(mod.wasDismissedRecently(), false);
    assert.doesNotThrow(() => mod.dismissInstall());
  });
});
