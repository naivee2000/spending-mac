import { invoke, isTauri } from "@tauri-apps/api/core";
import { demoCommand, demoSnapshot } from "./demo";
import type { Snapshot } from "./types";
export const native = isTauri();
let sampleMode = !native;
export const inDemo = () => sampleMode;
export function setDemo(value: boolean) {
  sampleMode = value || !native;
}
export async function getSnapshot(): Promise<Snapshot> {
  return sampleMode ? demoSnapshot() : invoke("get_snapshot");
}
export async function command<T = void>(
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  return sampleMode ? (demoCommand(name, args) as T) : invoke<T>(name, args);
}
