// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

export interface TextContent {
  readonly kind: 'text';
  readonly text: string;
}

export interface ImageContent {
  readonly kind: 'image';
  readonly bytes: Uint8Array;
  readonly mediaType: ImageMediaType;
}

/** What a user wants to show. */
export type Content = TextContent | ImageContent;

export type ContentKind = Content['kind'];
