import { existsSync } from "node:fs";
import path from "node:path";
import { findProcesses, launchDetached } from "@/server/services/process";

/**
 * Opens Veda as an app window, never as a tab in the normal browser. It is the same window the launcher
 * (launcher/veda.ps1) opens: Edge or Chrome in app mode with Veda's own profile folder. If that window is
 * already open, nothing more is opened, so a repeated trigger can never pile up windows.
 */

export type OpenWindowResult = "opened" | "already-open" | "no-browser" | "unsupported" | "failed";

export interface VedaWindowDeps {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  exists: (p: string) => boolean;
  findProcesses: (imageName: string) => Promise<{ pid: number; commandLine: string }[]>;
  launch: (file: string, args: string[]) => Promise<void>;
}

export const defaultVedaWindowDeps: VedaWindowDeps = {
  platform: process.platform,
  env: process.env,
  exists: existsSync,
  findProcesses,
  launch: launchDetached,
};

const BROWSER_IMAGES = ["msedge.exe", "chrome.exe"];

/** Edge first, then Chrome, in their usual install folders: the same order the launcher uses. */
export function findBrowser(deps: VedaWindowDeps = defaultVedaWindowDeps): string | null {
  const x86 = deps.env["ProgramFiles(x86)"];
  const programFiles = deps.env.ProgramFiles;
  const candidates = [
    x86 && path.win32.join(x86, "Microsoft", "Edge", "Application", "msedge.exe"),
    programFiles && path.win32.join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
    programFiles && path.win32.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
    x86 && path.win32.join(x86, "Google", "Chrome", "Application", "chrome.exe"),
  ];
  return candidates.find((candidate): candidate is string => Boolean(candidate) && deps.exists(candidate as string)) ?? null;
}

/** Veda's own browser profile, kept outside the project. It is what tells Veda's window from an ordinary one. */
export function windowProfileDir(deps: VedaWindowDeps = defaultVedaWindowDeps): string | null {
  const local = deps.env.LOCALAPPDATA;
  return local ? path.win32.join(local, "Veda", "window-profile") : null;
}

const normalise = (value: string) => value.toLowerCase().replace(/\//g, "\\");

export async function openVedaWindow(
  deps: VedaWindowDeps = defaultVedaWindowDeps,
  url = "http://127.0.0.1:3000",
): Promise<OpenWindowResult> {
  if (deps.platform !== "win32") return "unsupported";
  const browser = findBrowser(deps);
  const profile = windowProfileDir(deps);
  if (!browser || !profile) return "no-browser";

  try {
    for (const image of BROWSER_IMAGES) {
      const running = await deps.findProcesses(image);
      if (running.some((p) => normalise(p.commandLine).includes(normalise(profile)))) return "already-open";
    }
  } catch {
    // The list could not be read; opening the window is the safer mistake than never opening it.
  }

  try {
    await deps.launch(browser, [
      `--app=${url}`,
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--window-size=1360,880",
    ]);
    return "opened";
  } catch {
    return "failed";
  }
}
