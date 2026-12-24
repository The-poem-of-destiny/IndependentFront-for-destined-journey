/**
 * `playtest-report.mjs` 的类型声明 —— 让 `tests/playtest-report.test.ts` 能在
 * `typecheck:tools`（strict，无 allowJs）下解析这个 .mjs 模块。
 */

export interface PlaytestInputFile {
  name: string;
  data: unknown;
}

export declare function errorFingerprint(message: string): string;

export declare function buildPlaytestReport(
  files: PlaytestInputFile[],
  options?: { top?: number; now?: Date },
): string;

export declare function readPlaytestExportFile(filePath: string, thresholdBytes?: number): unknown;
