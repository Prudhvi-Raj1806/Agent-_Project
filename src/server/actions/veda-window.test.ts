import { describe, expect, it, vi } from "vitest";
import { findBrowser, openVedaWindow, windowProfileDir, type VedaWindowDeps } from "./veda-window";

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PROFILE = "C:\\Users\\Prudh\\AppData\\Local\\Veda\\window-profile";

function deps(overrides: Partial<VedaWindowDeps> = {}): VedaWindowDeps {
  return {
    platform: "win32",
    env: {
      LOCALAPPDATA: "C:\\Users\\Prudh\\AppData\\Local",
      ProgramFiles: "C:\\Program Files",
      "ProgramFiles(x86)": "C:\\Program Files (x86)",
    },
    exists: (p) => p === EDGE,
    findProcesses: vi.fn(async () => []),
    launch: vi.fn(async () => {}),
    ...overrides,
  };
}

describe("findBrowser", () => {
  it("prefers Edge, then Chrome", () => {
    expect(findBrowser(deps({ exists: () => true }))).toBe(EDGE);
    expect(findBrowser(deps({ exists: (p) => p === CHROME }))).toBe(CHROME);
  });

  it("is null when neither is installed", () => {
    expect(findBrowser(deps({ exists: () => false }))).toBeNull();
  });
});

describe("windowProfileDir", () => {
  it("is Veda's own window profile, the one the launcher uses", () => {
    expect(windowProfileDir(deps())).toBe(PROFILE);
  });

  it("is null without LOCALAPPDATA", () => {
    expect(windowProfileDir(deps({ env: {} }))).toBeNull();
  });
});

describe("openVedaWindow", () => {
  it("opens the app window, never a tab in the normal browser", async () => {
    const d = deps();
    expect(await openVedaWindow(d, "http://127.0.0.1:3000")).toBe("opened");
    expect(d.launch).toHaveBeenCalledTimes(1);
    const [file, args] = (d.launch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, string[]];
    expect(file).toBe(EDGE);
    expect(args).toContain("--app=http://127.0.0.1:3000");
    expect(args).toContain(`--user-data-dir=${PROFILE}`);
  });

  it("does not open a second window when the Veda window is already open", async () => {
    const d = deps({
      findProcesses: vi.fn(async () => [
        { pid: 1, commandLine: `"${EDGE}" --app=http://127.0.0.1:3000 --user-data-dir="${PROFILE}" --no-first-run` },
      ]),
    });
    expect(await openVedaWindow(d)).toBe("already-open");
    expect(d.launch).not.toHaveBeenCalled();
  });

  it("recognises its window whatever the slash style or letter case", async () => {
    const d = deps({
      findProcesses: vi.fn(async () => [
        { pid: 1, commandLine: `msedge.exe --user-data-dir=${PROFILE.replace(/\\/g, "/").toUpperCase()}` },
      ]),
    });
    expect(await openVedaWindow(d)).toBe("already-open");
  });

  it("is not fooled by an ordinary browser window of the same program", async () => {
    const d = deps({
      findProcesses: vi.fn(async () => [{ pid: 1, commandLine: `"${EDGE}" --profile-directory=Default` }]),
    });
    expect(await openVedaWindow(d)).toBe("opened");
    expect(d.launch).toHaveBeenCalledTimes(1);
  });

  it("reports when no browser is installed, without opening anything", async () => {
    const d = deps({ exists: () => false });
    expect(await openVedaWindow(d)).toBe("no-browser");
    expect(d.launch).not.toHaveBeenCalled();
  });

  it("does nothing off Windows", async () => {
    const d = deps({ platform: "linux" });
    expect(await openVedaWindow(d)).toBe("unsupported");
    expect(d.launch).not.toHaveBeenCalled();
  });

  it("reports failure when the window could not be started", async () => {
    const d = deps({
      launch: vi.fn(async () => {
        throw new Error("spawn failed");
      }),
    });
    expect(await openVedaWindow(d)).toBe("failed");
  });

  it("opens the window when the process list cannot be read", async () => {
    const d = deps({
      findProcesses: vi.fn(async () => {
        throw new Error("powershell timed out");
      }),
    });
    expect(await openVedaWindow(d)).toBe("opened");
  });
});
