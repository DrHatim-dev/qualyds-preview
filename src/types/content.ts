export type MediaKind = "video" | "image" | "model";

export interface ResponsiveMedia {
  source: string;
  kind: MediaKind;
  widthColumns: 3 | 4 | 5 | 6 | 8;
  position: 2 | 3 | 4 | 5 | 6 | 7 | 8;
  portrait?: boolean;
}

export interface ProjectSummary {
  name: string;
  slug: string;
  uri: string;
  type: string;
  specs: string[];
  description: string;
  media: ResponsiveMedia[];
}

export interface TextInterlude {
  eyebrow: string;
  copy: string;
}

export interface RuntimeAssetRecord {
  source: string;
  target: string;
  bytes: number;
  sha256: string;
  contentType: string;
}
