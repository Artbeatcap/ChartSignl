import type { CSSProperties } from 'react';

// Keep the scrollable viewport on web, where CSS viewport units are supported.
export const screenViewport = { height: '100vh', overflow: 'auto' } satisfies CSSProperties;
