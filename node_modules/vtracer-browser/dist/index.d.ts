//#region src/types.d.ts
/**
 * Options are named after the fields of `vtracer::Config` (camelCase), so
 * anything documented upstream applies here unchanged:
 * <https://docs.rs/vtracer/latest/vtracer/struct.Config.html>
 */
/** Starting point tuned for a kind of input. */
export type VTracerPreset =
/** Black-and-white line art (binary clustering). */
"bw" |
/** Flat, poster-like color with a fuller palette. */
"poster" |
/** Photographic input: heavier speckle filtering, coarser layering. */
"photo";
/** Which region-forming algorithm segments the image. */
export type VTracerClustering =
/** Hierarchical color clustering — the classic VTracer path. */
"color-cluster" |
/** Threshold to black/white, then cluster the foreground. */
"binary" |
/** Hierarchical watershed on the pixel graph. */
"watershed";
/** How a region's pixel outline becomes vector geometry. */
export type VTracerMode =
/** Exact pixel-lattice polyline; no smoothing. */
"pixel" |
/** Straight edges, fewer points. */
"polygon" |
/** Corner detection plus least-squares cubic Béziers. */
"spline";
/** How regions are combined into the final document. */
export type VTracerHierarchical =
/** Trace each layer and stack them in paint order. */
"stacked" |
/** Seam-free mosaic: each shared boundary is fitted once. */
"cutout";
/** Pipeline stage a {@link VTracerProgress} update belongs to. */
export type VTracerPhase =
/** Frontend segmentation (clustering) — usually the dominant cost. */
"segment" |
/** Compositing the segmentation into shapes. */
"compose" |
/** Output optimization passes. */
"optimize";
export interface VTracerProgress {
  phase: VTracerPhase;
  /** How far through that phase the pipeline is, `0..=1`. */
  fraction: number;
}
export type VTracerProgressHandler = (progress: VTracerProgress) => void;
export interface VTracerOptions {
  /** Start from a preset, then apply the fields below. Default: crate defaults. */
  preset?: VTracerPreset;
  /** Region-forming algorithm. Default `"color-cluster"`. */
  clustering?: VTracerClustering;
  /** Outline-to-geometry mode. Default `"spline"`. */
  mode?: VTracerMode;
  /** Layer combination. Default `"stacked"`. */
  hierarchical?: VTracerHierarchical;
  /** Speckle filter side length in px; the area threshold is its square. Default 4. */
  filterSpeckle?: number;
  /** Significant bits per RGB channel, `1..=8`. Default 6. */
  colorPrecision?: number;
  /** Color difference between gradient layers, `0..=255`. Default 16. */
  layerDifference?: number;
  /** Corner threshold in degrees, `0..=180`. Default 60. */
  cornerThreshold?: number;
  /** Segment length threshold in px. Default 4. */
  lengthThreshold?: number;
  /** Maximum least-squares refinement iterations per spline segment. Default 10. */
  maxIterations?: number;
  /** Splice threshold in degrees, `0..=180`. Default 45. */
  spliceThreshold?: number;
  /**
   * Curve simplification tolerance in px (paper.js style). Only affects
   * spline mode. Default off; `null` turns it off explicitly.
   */
  simplify?: number | null;
  /** Coordinate decimal places in the output. Default 2; `null` keeps full precision. */
  pathPrecision?: number | null;
  /**
   * Auto-quantize target color count. Default off; `null` turns it off
   * explicitly, `0` is a no-op.
   */
  maxColors?: number | null;
  /** Output optimization: 0 = off, 1 = quantize + cleanup, 2 = + shorthands/grouping. Default 1. */
  optimize?: 0 | 1 | 2;
  /** Binary-mode fixed threshold, `0..=255` (ignored with `binaryAdaptive`). Default 128. */
  binaryThreshold?: number;
  /** Binary mode: Bradley–Roth adaptive thresholding instead of a fixed cutoff. Default false. */
  binaryAdaptive?: boolean;
  /** Adaptive window side length in px; 0 = auto (~1/8 of the shorter side). Default 0. */
  binaryAdaptiveWindow?: number;
  /** Adaptive sensitivity: percent below the local mean, `0..=100`. Default 15. */
  binaryAdaptiveT?: number;
  /** Watershed clustering: where to cut the hierarchy. Default 128. */
  watershedDetail?: number;
}
export interface ConvertOptions extends VTracerOptions {
  /** Cap the traced width, downscaling the input if needed. */
  width?: number;
  /** Cap the traced height, downscaling the input if needed. */
  height?: number;
  /** Called as the pipeline advances. */
  onProgress?: VTracerProgressHandler;
}
export interface VTracerPixelsOptions extends VTracerOptions {
  /** Called as the pipeline advances. */
  onProgress?: VTracerProgressHandler;
}
export interface VTracer {
  /**
   * Trace an image into an SVG document. The image is decoded and, when
   * `width`/`height` are given, downscaled on a worker thread.
   */
  convert(input: ImageBitmapSource, options?: ConvertOptions): Promise<string>;
  /**
   * Trace a raw RGBA buffer (row-major, 4 bytes per pixel) into an SVG
   * document. `pixels.length` must be `width * height * 4`; the buffer is
   * copied, so the caller keeps it.
   */
  convertPixels(pixels: Uint8Array | Uint8ClampedArray, width: number, height: number, options?: VTracerPixelsOptions): Promise<string>;
  /**
   * Stop the worker. Pending and later conversions reject; the instance is
   * unusable afterwards, create a new one to trace again.
   */
  terminate(): void;
}
//#endregion
//#region src/index.d.ts
export declare function createVTracer(): VTracer;
//#endregion