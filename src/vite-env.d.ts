/// <reference types="vite/client" />

declare module "virtual:kalamos-export-fonts" {
  export interface VirtualExportFontFace {
    readonly family: string;
    readonly weight: number;
    readonly style: "normal" | "italic";
    readonly rangeIndex: number;
    readonly url: string;
  }
  export const UNICODE_RANGES: readonly string[];
  export const EXPORT_FONT_FACES: readonly VirtualExportFontFace[];
}
